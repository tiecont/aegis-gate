use bytes::BytesMut;
use std::{
    io,
    pin::Pin,
    task::{Context, Poll, Waker},
};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};

const MAX_HEADER_BYTES: usize = 32768;
const MAX_HEADERS: usize = 64;
const MAX_CHUNK_LINE: usize = 8192;
const REJECT_400_RESPONSE: &[u8] =
    b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ChunkPhase {
    SizeLine,
    Data(u64),
    DataCrLf,
    Trailers { bytes: usize, count: usize },
}

#[derive(Debug)]
enum State {
    ReadingHead,
    FixedBody(u64),
    ChunkedBody(ChunkPhase),
    AwaitingUpgradeResponse {
        resp_prefix: [u8; 16],
        resp_len: usize,
        read_waker: Option<Waker>,
    },
    Passthrough,
    WritingReject {
        pos: usize,
    },
    FlushingReject,
    ShuttingDownReject,
    Closed,
}

enum HeadParse {
    Complete { head_len: usize, next_state: State },
    Partial,
    Invalid,
}

/// Strict HTTP/1.x ingress wire filter placed directly between rustls and Hyper.
///
/// Validates request-lines, header syntax, framing (`Content-Length` vs
/// `Transfer-Encoding`), `#fragment` targets, chunked bodies, trailers, and
/// pre-`101` upgrade boundaries before Hyper or any origin ever sees a byte.
pub struct StrictHttp1Io<S> {
    inner: S,
    read_buf: BytesMut,
    approved_out: BytesMut,
    state: State,
    requests_forwarded: u64,
}

impl<S> StrictHttp1Io<S> {
    pub fn new(inner: S) -> Self {
        Self {
            inner,
            read_buf: BytesMut::with_capacity(8192),
            approved_out: BytesMut::with_capacity(8192),
            state: State::ReadingHead,
            requests_forwarded: 0,
        }
    }

    fn reject(&mut self) {
        self.read_buf.clear();
        self.approved_out.clear();
        if self.requests_forwarded == 0 {
            self.state = State::WritingReject { pos: 0 };
        } else {
            self.state = State::Closed;
        }
    }
}

fn trim_ows(mut value: &[u8]) -> &[u8] {
    while let Some(&first) = value.first() {
        if first == b' ' || first == b'\t' {
            value = &value[1..];
        } else {
            break;
        }
    }
    while let Some(&last) = value.last() {
        if last == b' ' || last == b'\t' {
            value = &value[..value.len() - 1];
        } else {
            break;
        }
    }
    value
}

fn is_header_name_token(byte: u8) -> bool {
    matches!(
        byte,
        b'A'..=b'Z'
            | b'a'..=b'z'
            | b'0'..=b'9'
            | b'!'
            | b'#'
            | b'$'
            | b'%'
            | b'&'
            | b'\''
            | b'*'
            | b'+'
            | b'-'
            | b'.'
            | b'^'
            | b'_'
            | b'`'
            | b'|'
            | b'~'
    )
}

fn is_header_value_byte(byte: u8) -> bool {
    byte == b'\t' || (0x20..=0x7e).contains(&byte) || byte >= 0x80
}

fn find_crlf(buf: &[u8]) -> Option<usize> {
    buf.windows(2).position(|pair| pair == b"\r\n")
}

fn has_bare_lf(buf: &[u8]) -> bool {
    buf.iter()
        .enumerate()
        .any(|(idx, &byte)| byte == b'\n' && (idx == 0 || buf[idx - 1] != b'\r'))
}

fn is_valid_trailer_line(line: &[u8]) -> bool {
    if line.is_empty() || line[0] == b' ' || line[0] == b'\t' {
        return false;
    }
    if line.contains(&b'\r') || line.contains(&b'\n') {
        return false;
    }
    let Some(colon) = line.iter().position(|&b| b == b':') else {
        return false;
    };
    let name = &line[..colon];
    let value = &line[colon + 1..];
    !name.is_empty()
        && name.iter().all(|&b| is_header_name_token(b))
        && value.iter().all(|&b| is_header_value_byte(b))
}

fn parse_head(buf: &[u8]) -> HeadParse {
    let mut headers = [httparse::EMPTY_HEADER; MAX_HEADERS];
    let mut req = httparse::Request::new(&mut headers);
    let head_len = match req.parse(buf) {
        Ok(httparse::Status::Complete(len)) => len,
        Ok(httparse::Status::Partial) => return HeadParse::Partial,
        Err(_) => return HeadParse::Invalid,
    };
    if head_len > MAX_HEADER_BYTES || has_bare_lf(&buf[..head_len]) {
        return HeadParse::Invalid;
    }
    if !matches!(req.version, Some(0 | 1)) {
        return HeadParse::Invalid;
    }
    let Some(path) = req.path else {
        return HeadParse::Invalid;
    };
    if path.as_bytes().contains(&b'#') {
        return HeadParse::Invalid;
    }

    let mut cl_values: Vec<&[u8]> = Vec::new();
    let mut te_values: Vec<&[u8]> = Vec::new();
    let mut host_count: usize = 0;
    let mut has_upgrade = false;

    for header in req.headers.iter() {
        if header.name.eq_ignore_ascii_case("content-length") {
            cl_values.push(header.value);
        } else if header.name.eq_ignore_ascii_case("transfer-encoding") {
            te_values.push(header.value);
        } else if header.name.eq_ignore_ascii_case("host") {
            host_count += 1;
        } else if header.name.eq_ignore_ascii_case("upgrade") {
            has_upgrade = true;
        }
    }

    if !cl_values.is_empty() && !te_values.is_empty() {
        return HeadParse::Invalid;
    }
    let is_chunked = if te_values.is_empty() {
        false
    } else if te_values.len() == 1 && trim_ows(te_values[0]).eq_ignore_ascii_case(b"chunked") {
        true
    } else {
        return HeadParse::Invalid;
    };

    if cl_values.len() > 1 || host_count > 1 {
        return HeadParse::Invalid;
    }

    let cl: u64 = if let Some(&raw_cl) = cl_values.first() {
        let trimmed = trim_ows(raw_cl);
        if trimmed.is_empty() || !trimmed.iter().all(u8::is_ascii_digit) {
            return HeadParse::Invalid;
        }
        let Ok(text) = std::str::from_utf8(trimmed) else {
            return HeadParse::Invalid;
        };
        let Ok(parsed) = text.parse::<u64>() else {
            return HeadParse::Invalid;
        };
        parsed
    } else {
        0
    };

    let next_state = if has_upgrade && cl == 0 && !is_chunked {
        State::AwaitingUpgradeResponse {
            resp_prefix: [0; 16],
            resp_len: 0,
            read_waker: None,
        }
    } else if is_chunked {
        State::ChunkedBody(ChunkPhase::SizeLine)
    } else if cl > 0 {
        State::FixedBody(cl)
    } else {
        State::ReadingHead
    };

    HeadParse::Complete {
        head_len,
        next_state,
    }
}

fn poll_read_into_bytes<S: AsyncRead + Unpin>(
    inner: &mut S,
    cx: &mut Context<'_>,
    dest: &mut BytesMut,
    max_bytes: usize,
) -> Poll<io::Result<usize>> {
    let mut tmp = [0u8; 8192];
    let limit = max_bytes.min(tmp.len());
    let mut read_buf = ReadBuf::new(&mut tmp[..limit]);
    match Pin::new(inner).poll_read(cx, &mut read_buf) {
        Poll::Ready(Ok(())) => {
            let n = read_buf.filled().len();
            if n > 0 {
                dest.extend_from_slice(read_buf.filled());
            }
            Poll::Ready(Ok(n))
        }
        Poll::Ready(Err(err)) => Poll::Ready(Err(err)),
        Poll::Pending => Poll::Pending,
    }
}

impl<S: AsyncRead + AsyncWrite + Unpin> StrictHttp1Io<S> {
    fn poll_reject(&mut self, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        loop {
            match self.state {
                State::WritingReject { mut pos } => {
                    while pos < REJECT_400_RESPONSE.len() {
                        match Pin::new(&mut self.inner).poll_write(cx, &REJECT_400_RESPONSE[pos..])
                        {
                            Poll::Ready(Ok(0)) | Poll::Ready(Err(_)) => {
                                self.state = State::Closed;
                                return Poll::Ready(Ok(()));
                            }
                            Poll::Ready(Ok(n)) => {
                                pos += n;
                                self.state = State::WritingReject { pos };
                            }
                            Poll::Pending => {
                                self.state = State::WritingReject { pos };
                                return Poll::Pending;
                            }
                        }
                    }
                    self.state = State::FlushingReject;
                }
                State::FlushingReject => match Pin::new(&mut self.inner).poll_flush(cx) {
                    Poll::Ready(Ok(())) => {
                        self.state = State::ShuttingDownReject;
                    }
                    Poll::Ready(Err(_)) => {
                        self.state = State::Closed;
                        return Poll::Ready(Ok(()));
                    }
                    Poll::Pending => return Poll::Pending,
                },
                State::ShuttingDownReject => match Pin::new(&mut self.inner).poll_shutdown(cx) {
                    Poll::Ready(_) => {
                        self.state = State::Closed;
                        return Poll::Ready(Ok(()));
                    }
                    Poll::Pending => return Poll::Pending,
                },
                _ => return Poll::Ready(Ok(())),
            }
        }
    }

    fn poll_reading_head(&mut self, cx: &mut Context<'_>) -> Option<Poll<io::Result<()>>> {
        if !self.read_buf.is_empty() {
            match parse_head(&self.read_buf) {
                HeadParse::Complete {
                    head_len,
                    next_state,
                } => {
                    self.approved_out
                        .extend_from_slice(&self.read_buf.split_to(head_len));
                    self.requests_forwarded += 1;
                    self.state = next_state;
                    return None;
                }
                HeadParse::Invalid => {
                    self.reject();
                    return None;
                }
                HeadParse::Partial => {
                    if self.read_buf.len() >= MAX_HEADER_BYTES {
                        self.reject();
                        return None;
                    }
                }
            }
        }

        let max_to_read = MAX_HEADER_BYTES.saturating_sub(self.read_buf.len());
        if max_to_read == 0 {
            self.reject();
            return None;
        }
        match poll_read_into_bytes(&mut self.inner, cx, &mut self.read_buf, max_to_read) {
            Poll::Ready(Ok(0)) => {
                if self.read_buf.is_empty() {
                    self.state = State::Closed;
                    Some(Poll::Ready(Ok(())))
                } else {
                    self.reject();
                    None
                }
            }
            Poll::Ready(Ok(_)) => None,
            Poll::Ready(Err(err)) => {
                self.state = State::Closed;
                Some(Poll::Ready(Err(err)))
            }
            Poll::Pending => Some(Poll::Pending),
        }
    }

    fn poll_fixed_body(
        &mut self,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
        mut remaining: u64,
    ) -> Poll<io::Result<()>> {
        if !self.read_buf.is_empty() {
            let n = (self.read_buf.len() as u64)
                .min(remaining)
                .min(buf.remaining() as u64) as usize;
            buf.put_slice(&self.read_buf.split_to(n));
            remaining -= n as u64;
            self.state = if remaining == 0 {
                State::ReadingHead
            } else {
                State::FixedBody(remaining)
            };
            return Poll::Ready(Ok(()));
        }

        let mut tmp = [0u8; 8192];
        let max = remaining.min(buf.remaining() as u64).min(tmp.len() as u64) as usize;
        let mut sub = ReadBuf::new(&mut tmp[..max]);
        match Pin::new(&mut self.inner).poll_read(cx, &mut sub) {
            Poll::Ready(Ok(())) => {
                let n = sub.filled().len();
                if n == 0 {
                    self.state = State::Closed;
                    return Poll::Ready(Ok(()));
                }
                buf.put_slice(&sub.filled()[..n]);
                remaining -= n as u64;
                self.state = if remaining == 0 {
                    State::ReadingHead
                } else {
                    State::FixedBody(remaining)
                };
                Poll::Ready(Ok(()))
            }
            Poll::Ready(Err(err)) => {
                self.state = State::Closed;
                Poll::Ready(Err(err))
            }
            Poll::Pending => Poll::Pending,
        }
    }

    fn poll_chunked_body(
        &mut self,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
        phase: ChunkPhase,
    ) -> Option<Poll<io::Result<()>>> {
        match phase {
            ChunkPhase::SizeLine => {
                if !self.read_buf.is_empty() {
                    if !self.read_buf[0].is_ascii_hexdigit() {
                        self.reject();
                        return None;
                    }
                    match httparse::parse_chunk_size(&self.read_buf) {
                        Ok(httparse::Status::Complete((consumed, size))) => {
                            if consumed > MAX_CHUNK_LINE {
                                self.reject();
                                return None;
                            }
                            self.approved_out
                                .extend_from_slice(&self.read_buf.split_to(consumed));
                            self.state = if size > 0 {
                                State::ChunkedBody(ChunkPhase::Data(size))
                            } else {
                                State::ChunkedBody(ChunkPhase::Trailers { bytes: 0, count: 0 })
                            };
                            return None;
                        }
                        Ok(httparse::Status::Partial) => {
                            if self.read_buf.len() >= MAX_CHUNK_LINE {
                                self.reject();
                                return None;
                            }
                        }
                        Err(_) => {
                            self.reject();
                            return None;
                        }
                    }
                }

                let max_to_read = MAX_CHUNK_LINE.saturating_sub(self.read_buf.len());
                if max_to_read == 0 {
                    self.reject();
                    return None;
                }
                match poll_read_into_bytes(&mut self.inner, cx, &mut self.read_buf, max_to_read) {
                    Poll::Ready(Ok(0)) => {
                        self.reject();
                        None
                    }
                    Poll::Ready(Ok(_)) => None,
                    Poll::Ready(Err(err)) => {
                        self.state = State::Closed;
                        Some(Poll::Ready(Err(err)))
                    }
                    Poll::Pending => Some(Poll::Pending),
                }
            }
            ChunkPhase::Data(mut remaining) => {
                if !self.read_buf.is_empty() {
                    let n = (self.read_buf.len() as u64)
                        .min(remaining)
                        .min(buf.remaining() as u64) as usize;
                    buf.put_slice(&self.read_buf.split_to(n));
                    remaining -= n as u64;
                    self.state = if remaining == 0 {
                        State::ChunkedBody(ChunkPhase::DataCrLf)
                    } else {
                        State::ChunkedBody(ChunkPhase::Data(remaining))
                    };
                    return Some(Poll::Ready(Ok(())));
                }

                let mut tmp = [0u8; 8192];
                let max = remaining.min(buf.remaining() as u64).min(tmp.len() as u64) as usize;
                let mut sub = ReadBuf::new(&mut tmp[..max]);
                match Pin::new(&mut self.inner).poll_read(cx, &mut sub) {
                    Poll::Ready(Ok(())) => {
                        let n = sub.filled().len();
                        if n == 0 {
                            self.state = State::Closed;
                            return Some(Poll::Ready(Ok(())));
                        }
                        buf.put_slice(&sub.filled()[..n]);
                        remaining -= n as u64;
                        self.state = if remaining == 0 {
                            State::ChunkedBody(ChunkPhase::DataCrLf)
                        } else {
                            State::ChunkedBody(ChunkPhase::Data(remaining))
                        };
                        Some(Poll::Ready(Ok(())))
                    }
                    Poll::Ready(Err(err)) => {
                        self.state = State::Closed;
                        Some(Poll::Ready(Err(err)))
                    }
                    Poll::Pending => Some(Poll::Pending),
                }
            }
            ChunkPhase::DataCrLf => {
                if !self.read_buf.is_empty() && self.read_buf[0] != b'\r' {
                    self.reject();
                    return None;
                }
                if self.read_buf.len() >= 2 {
                    if &self.read_buf[..2] != b"\r\n" {
                        self.reject();
                        return None;
                    }
                    self.approved_out
                        .extend_from_slice(&self.read_buf.split_to(2));
                    self.state = State::ChunkedBody(ChunkPhase::SizeLine);
                    return None;
                }
                let needed = 2 - self.read_buf.len();
                match poll_read_into_bytes(&mut self.inner, cx, &mut self.read_buf, needed.max(64))
                {
                    Poll::Ready(Ok(0)) => {
                        self.reject();
                        None
                    }
                    Poll::Ready(Ok(_)) => None,
                    Poll::Ready(Err(err)) => {
                        self.state = State::Closed;
                        Some(Poll::Ready(Err(err)))
                    }
                    Poll::Pending => Some(Poll::Pending),
                }
            }
            ChunkPhase::Trailers { bytes, count } => {
                if let Some(line_end) = find_crlf(&self.read_buf) {
                    if line_end == 0 {
                        self.approved_out
                            .extend_from_slice(&self.read_buf.split_to(2));
                        self.state = State::ReadingHead;
                        return None;
                    }
                    let line_total = line_end + 2;
                    if line_total > MAX_CHUNK_LINE
                        || bytes + line_total > MAX_HEADER_BYTES
                        || count >= MAX_HEADERS
                        || !is_valid_trailer_line(&self.read_buf[..line_end])
                    {
                        self.reject();
                        return None;
                    }
                    self.approved_out
                        .extend_from_slice(&self.read_buf.split_to(line_total));
                    self.state = State::ChunkedBody(ChunkPhase::Trailers {
                        bytes: bytes + line_total,
                        count: count + 1,
                    });
                    return None;
                }

                if self.read_buf.len() >= MAX_CHUNK_LINE
                    || bytes + self.read_buf.len() >= MAX_HEADER_BYTES
                    || has_bare_lf(&self.read_buf)
                {
                    self.reject();
                    return None;
                }
                let max_to_read = (MAX_HEADER_BYTES - bytes)
                    .min(MAX_CHUNK_LINE)
                    .saturating_sub(self.read_buf.len());
                if max_to_read == 0 {
                    self.reject();
                    return None;
                }
                match poll_read_into_bytes(&mut self.inner, cx, &mut self.read_buf, max_to_read) {
                    Poll::Ready(Ok(0)) => {
                        self.reject();
                        None
                    }
                    Poll::Ready(Ok(_)) => None,
                    Poll::Ready(Err(err)) => {
                        self.state = State::Closed;
                        Some(Poll::Ready(Err(err)))
                    }
                    Poll::Pending => Some(Poll::Pending),
                }
            }
        }
    }
}

impl<S: AsyncRead + AsyncWrite + Unpin> AsyncRead for StrictHttp1Io<S> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        if buf.remaining() == 0 {
            return Poll::Ready(Ok(()));
        }

        loop {
            if !self.approved_out.is_empty() {
                let n = self.approved_out.len().min(buf.remaining());
                buf.put_slice(&self.approved_out.split_to(n));
                return Poll::Ready(Ok(()));
            }

            match &mut self.state {
                State::ReadingHead => {
                    if let Some(poll) = self.poll_reading_head(cx) {
                        return poll;
                    }
                }
                State::FixedBody(remaining) => {
                    let rem = *remaining;
                    return self.poll_fixed_body(cx, buf, rem);
                }
                State::ChunkedBody(phase) => {
                    let phase = *phase;
                    if let Some(poll) = self.poll_chunked_body(cx, buf, phase) {
                        return poll;
                    }
                }
                State::AwaitingUpgradeResponse { read_waker, .. } => {
                    *read_waker = Some(cx.waker().clone());
                    return Poll::Pending;
                }
                State::Passthrough => {
                    if !self.read_buf.is_empty() {
                        let n = self.read_buf.len().min(buf.remaining());
                        buf.put_slice(&self.read_buf.split_to(n));
                        return Poll::Ready(Ok(()));
                    }
                    return Pin::new(&mut self.inner).poll_read(cx, buf);
                }
                State::WritingReject { .. } | State::FlushingReject | State::ShuttingDownReject => {
                    return self.poll_reject(cx);
                }
                State::Closed => return Poll::Ready(Ok(())),
            }
        }
    }
}

impl<S: AsyncRead + AsyncWrite + Unpin> AsyncWrite for StrictHttp1Io<S> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        if matches!(
            self.state,
            State::WritingReject { .. } | State::FlushingReject | State::ShuttingDownReject
        ) {
            return Poll::Ready(Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "connection rejected",
            )));
        }

        let n = match Pin::new(&mut self.inner).poll_write(cx, buf) {
            Poll::Ready(Ok(n)) => n,
            other => return other,
        };

        if let State::AwaitingUpgradeResponse {
            resp_prefix,
            resp_len,
            read_waker,
        } = &mut self.state
        {
            let take = (resp_prefix.len() - *resp_len).min(n);
            resp_prefix[*resp_len..*resp_len + take].copy_from_slice(&buf[..take]);
            *resp_len += take;
            if *resp_len >= 13 {
                let prefix = &resp_prefix[..*resp_len];
                let is_101 = prefix.starts_with(b"HTTP/1.1 101 ")
                    || prefix.starts_with(b"HTTP/1.1 101\r")
                    || prefix.starts_with(b"HTTP/1.0 101 ")
                    || prefix.starts_with(b"HTTP/1.0 101\r");
                let waker = read_waker.take();
                self.state = if is_101 {
                    State::Passthrough
                } else {
                    State::Closed
                };
                if let Some(waker) = waker {
                    waker.wake();
                }
            }
        }

        Poll::Ready(Ok(n))
    }

    fn is_write_vectored(&self) -> bool {
        false
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        if matches!(
            self.state,
            State::WritingReject { .. } | State::FlushingReject | State::ShuttingDownReject
        ) {
            return Poll::Ready(Ok(()));
        }
        Pin::new(&mut self.inner).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        if let State::AwaitingUpgradeResponse { read_waker, .. } = &mut self.state {
            let waker = read_waker.take();
            self.state = State::Closed;
            if let Some(waker) = waker {
                waker.wake();
            }
        }
        if matches!(
            self.state,
            State::WritingReject { .. } | State::FlushingReject | State::ShuttingDownReject
        ) {
            return Poll::Ready(Ok(()));
        }
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt, duplex};

    async fn read_to_eof_and_response(wire: &[u8]) -> (Vec<u8>, Vec<u8>) {
        let (mut client, server) = duplex(65536);
        let mut filter = StrictHttp1Io::new(server);
        client.write_all(wire).await.unwrap();
        client.shutdown().await.unwrap();

        let mut forwarded = Vec::new();
        filter.read_to_end(&mut forwarded).await.unwrap();
        drop(filter);

        let mut resp = Vec::new();
        client.read_to_end(&mut resp).await.unwrap();
        (forwarded, resp)
    }

    #[tokio::test]
    async fn rejects_cl_te_and_te_cl_and_pipelined_variants() {
        for wire in [
            b"POST / HTTP/1.1\r\nHost: edge-a.test\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n0\r\n\r\n".as_slice(),
            b"POST / HTTP/1.1\r\nHost: edge-a.test\r\nTransfer-Encoding: chunked\r\nContent-Length: 4\r\nConnection: close\r\n\r\n0\r\n\r\n".as_slice(),
            b"POST /echo HTTP/1.1\r\nHost: edge-a.test\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\nGET /smuggled HTTP/1.1\r\nHost: edge-a.test\r\nConnection: close\r\n\r\n".as_slice(),
            b"POST /echo HTTP/1.1\r\nHost: edge-a.test\r\nTransfer-Encoding: chunked\r\nContent-Length: 4\r\n\r\n0\r\n\r\nGET /smuggled HTTP/1.1\r\nHost: edge-a.test\r\nConnection: close\r\n\r\n".as_slice(),
        ] {
            let (forwarded, resp) = read_to_eof_and_response(wire).await;
            assert!(forwarded.is_empty(), "forwarded bytes: {forwarded:?}");
            assert_eq!(resp, REJECT_400_RESPONSE);
        }
    }

    #[tokio::test]
    async fn rejects_fragment_obs_fold_and_bad_headers() {
        for wire in [
            b"GET /path#fragment HTTP/1.1\r\nHost: edge-a.test\r\nConnection: close\r\n\r\n".as_slice(),
            b"GET / HTTP/1.1\r\nHost: edge-a.test\r\nX-Folded: first\r\n second\r\nConnection: close\r\n\r\n".as_slice(),
            b"GET / HTTP/1.1\r\nHost: edge-a.test\r\nBad Header: value\r\nConnection: close\r\n\r\n".as_slice(),
            b"GET / HTTP/1.1\r\nHost : edge-a.test\r\nConnection: close\r\n\r\n".as_slice(),
            b"GET / HTTP/1.1\r\nHost: edge-a.test\r\nX-Lab: before\x00after\r\nConnection: close\r\n\r\n".as_slice(),
            b"POST / HTTP/1.1\r\nHost: edge-a.test\r\nContent-Length: +0\r\nConnection: close\r\n\r\n".as_slice(),
            b"POST / HTTP/1.1\r\nHost: edge-a.test\r\nContent-Length: -1\r\nConnection: close\r\n\r\n".as_slice(),
            b"POST / HTTP/1.1\r\nHost: edge-a.test\r\nContent-Length: 1, 2\r\nConnection: close\r\n\r\nx".as_slice(),
            b"POST / HTTP/1.1\r\nHost: edge-a.test\r\nTransfer-Encoding: chunked, chunked\r\nConnection: close\r\n\r\n0\r\n\r\n".as_slice(),
            b"POST / HTTP/1.1\r\nHost: edge-a.test\r\nTransfer-Encoding: chunked\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n0\r\n\r\n".as_slice(),
            b"POST / HTTP/1.1\r\nHost: edge-a.test\r\nTransfer-Encoding: chunked, gzip\r\nConnection: close\r\n\r\n0\r\n\r\n".as_slice(),
        ] {
            let (forwarded, resp) = read_to_eof_and_response(wire).await;
            assert!(forwarded.is_empty(), "forwarded bytes: {forwarded:?}");
            assert_eq!(resp, REJECT_400_RESPONSE);
        }
    }

    #[tokio::test]
    async fn rejects_obs_fold_trailer_and_preserves_valid_chunked_pipeline() {
        let bad_trailer = b"POST / HTTP/1.1\r\nHost: edge-a.test\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\nX-Tr: a\r\n b\r\n\r\nGET /next HTTP/1.1\r\nHost: edge-a.test\r\n\r\n";
        let (forwarded, resp) = read_to_eof_and_response(bad_trailer).await;
        assert!(!forwarded.windows(5).any(|w| w == b"/next"));
        assert!(!forwarded.windows(3).any(|w| w == b" b\r"));
        assert!(resp.is_empty(), "must not corrupt response on request #1");

        let valid_chunked = b"POST /chunk HTTP/1.1\r\nHost: edge-a.test\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\nX-Tr: ok\r\n\r\nGET /next HTTP/1.1\r\nHost: edge-a.test\r\nConnection: close\r\n\r\n";
        let (forwarded, resp) = read_to_eof_and_response(valid_chunked).await;
        assert_eq!(forwarded, valid_chunked);
        assert!(resp.is_empty());
    }

    #[tokio::test]
    async fn valid_pipelining_and_streaming_fixed_body() {
        let reqs = b"GET /pipeline%2Ffirst?x=%2520 HTTP/1.1\r\nHost: edge-a.test\r\nConnection: keep-alive\r\n\r\nGET /pipeline%20second HTTP/1.1\r\nHost: edge-a.test\r\nConnection: close\r\n\r\n";
        let (forwarded, resp) = read_to_eof_and_response(reqs).await;
        assert_eq!(forwarded, reqs);
        assert!(resp.is_empty());

        let (mut client, server) = duplex(65536);
        let mut filter = StrictHttp1Io::new(server);
        let head = b"POST /upload HTTP/1.1\r\nHost: edge-a.test\r\nContent-Length: 10\r\n\r\n";
        client.write_all(head).await.unwrap();
        client.write_all(b"12345").await.unwrap();

        let mut buf = [0u8; 256];
        let mut got = Vec::new();
        while got.len() < head.len() + 5 {
            let n = filter.read(&mut buf).await.unwrap();
            assert!(n > 0);
            got.extend_from_slice(&buf[..n]);
        }
        assert_eq!(
            &got,
            b"POST /upload HTTP/1.1\r\nHost: edge-a.test\r\nContent-Length: 10\r\n\r\n12345"
        );

        client.write_all(b"67890").await.unwrap();
        client.shutdown().await.unwrap();
        filter.read_to_end(&mut got).await.unwrap();
        assert_eq!(
            &got,
            b"POST /upload HTTP/1.1\r\nHost: edge-a.test\r\nContent-Length: 10\r\n\r\n1234567890"
        );
    }

    #[tokio::test]
    async fn upgrade_101_passes_through_and_200_drops_preread() {
        let upgrade_wire = b"GET /ws HTTP/1.1\r\nHost: edge-a.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\nWSFRAME";
        let (mut client, server) = duplex(65536);
        let mut filter = StrictHttp1Io::new(server);
        client.write_all(upgrade_wire).await.unwrap();

        let head_len = upgrade_wire.len() - b"WSFRAME".len();
        let mut got = vec![0u8; head_len];
        filter.read_exact(&mut got).await.unwrap();
        assert_eq!(&got, &upgrade_wire[..head_len]);

        let mut frame = [0u8; 16];
        assert!(
            tokio::time::timeout(
                std::time::Duration::from_millis(30),
                filter.read(&mut frame)
            )
            .await
            .is_err(),
            "preread bytes must wait for response status"
        );

        filter
            .write_all(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n")
            .await
            .unwrap();
        let n = filter.read(&mut frame).await.unwrap();
        assert_eq!(&frame[..n], b"WSFRAME");

        // Now verify 200 OK drops preread pipelined bytes
        let (mut client2, server2) = duplex(65536);
        let mut filter2 = StrictHttp1Io::new(server2);
        let declined_wire = b"GET /premature HTTP/1.1\r\nHost: edge-a.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\nGET / HTTP/1.1\r\nHost: edge-b.test\r\n\r\n";
        client2.write_all(declined_wire).await.unwrap();
        let head2_len = declined_wire.len() - b"GET / HTTP/1.1\r\nHost: edge-b.test\r\n\r\n".len();
        let mut got2 = vec![0u8; head2_len];
        filter2.read_exact(&mut got2).await.unwrap();

        filter2
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
        let n2 = filter2.read(&mut frame).await.unwrap();
        assert_eq!(
            n2, 0,
            "declined upgrade must return EOF without forwarding preread"
        );
    }

    #[tokio::test]
    async fn single_byte_arrival_and_oversized_head() {
        let req = b"GET /one-byte HTTP/1.1\r\nHost: edge-a.test\r\nConnection: close\r\n\r\n";
        let (mut client, server) = duplex(65536);
        let mut filter = StrictHttp1Io::new(server);
        let writer = tokio::spawn(async move {
            for &b in req {
                client.write_all(&[b]).await.unwrap();
                tokio::task::yield_now().await;
            }
            client.shutdown().await.unwrap();
        });
        let mut forwarded = Vec::new();
        filter.read_to_end(&mut forwarded).await.unwrap();
        writer.await.unwrap();
        assert_eq!(forwarded, req);

        let mut big = Vec::from(b"GET / HTTP/1.1\r\nHost: edge-a.test\r\nX-Big: ".as_slice());
        big.resize(MAX_HEADER_BYTES + 64, b'a');
        big.extend_from_slice(b"\r\n\r\n");
        let (forwarded_big, resp_big) = read_to_eof_and_response(&big).await;
        assert!(forwarded_big.is_empty());
        assert_eq!(resp_big, REJECT_400_RESPONSE);
    }
}
