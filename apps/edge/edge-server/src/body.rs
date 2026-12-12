//! Bounded streaming HTTP body wrapper without unbounded buffering.

use bytes::Bytes;
use http_body_util::{BodyExt, Full, combinators::UnsyncBoxBody};
use hyper::body::{Body, Frame, Incoming, SizeHint};
use std::{
    pin::Pin,
    sync::Arc,
    task::{Context, Poll},
    time::Duration,
};
use tokio::{
    sync::OwnedSemaphorePermit,
    time::{Instant, Sleep, sleep},
};

pub type BoxError = Box<dyn std::error::Error + Send + Sync>;
pub type ProxyBody = UnsyncBoxBody<Bytes, BoxError>;

pub fn empty() -> ProxyBody {
    Full::new(Bytes::new())
        .map_err(|never| match never {})
        .boxed_unsync()
}

pub fn full(bytes: Bytes) -> ProxyBody {
    Full::new(bytes)
        .map_err(|never| match never {})
        .boxed_unsync()
}

/// Counts decoded payload bytes and enforces an idle frame deadline while holding the request permit.
pub struct Streaming {
    inner: Incoming,
    remaining: usize,
    deadline: Pin<Box<Sleep>>,
    idle_timeout: Duration,
    _permit: Arc<OwnedSemaphorePermit>,
}

impl Streaming {
    pub fn wrap(
        inner: Incoming,
        max_bytes: usize,
        idle_timeout: Duration,
        permit: Arc<OwnedSemaphorePermit>,
    ) -> ProxyBody {
        Self {
            inner,
            remaining: max_bytes,
            deadline: Box::pin(sleep(idle_timeout)),
            idle_timeout,
            _permit: permit,
        }
        .boxed_unsync()
    }
}

impl Body for Streaming {
    type Data = Bytes;
    type Error = BoxError;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, BoxError>>> {
        match Pin::new(&mut self.inner).poll_frame(cx) {
            Poll::Ready(Some(Ok(frame))) => {
                if let Some(bytes) = frame.data_ref() {
                    if bytes.len() > self.remaining {
                        return Poll::Ready(Some(Err("stream byte limit exceeded".into())));
                    }
                    self.remaining -= bytes.len();
                }
                let next = Instant::now() + self.idle_timeout;
                self.deadline.as_mut().reset(next);
                Poll::Ready(Some(Ok(frame)))
            }
            Poll::Ready(Some(Err(err))) => Poll::Ready(Some(Err(err.into()))),
            Poll::Ready(None) => Poll::Ready(None),
            Poll::Pending => {
                if self.deadline.as_mut().poll(cx).is_ready() {
                    Poll::Ready(Some(Err("stream idle timeout".into())))
                } else {
                    Poll::Pending
                }
            }
        }
    }

    fn is_end_stream(&self) -> bool {
        self.inner.is_end_stream()
    }

    fn size_hint(&self) -> SizeHint {
        self.inner.size_hint()
    }
}
