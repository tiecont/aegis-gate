//! Offline contract and snapshot verifier; successful parsing never activates configuration.
use edge_types::{
    ErrorEnvelope, MAX_ERROR_BYTES,
    snapshot::{MAX_ARTIFACT_BYTES, MAX_TRUST_BYTES, TrustStore, verify_snapshot},
};
use std::{
    fs::{self, File},
    io::Read,
    path::Path,
    process::ExitCode,
    time::{SystemTime, UNIX_EPOCH},
};

fn read_bounded_no_symlink(path: &Path, max_bytes: usize) -> Result<Vec<u8>, ()> {
    let meta = fs::symlink_metadata(path).map_err(|_| ())?;
    if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > max_bytes as u64 {
        return Err(());
    }
    let file = File::open(path).map_err(|_| ())?;
    let mut bytes = Vec::new();
    file.take((max_bytes + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| ())?;
    if bytes.len() > max_bytes {
        return Err(());
    }
    Ok(bytes)
}

fn current_unix_secs() -> Result<i64, ()> {
    let dur = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| ())?;
    i64::try_from(dur.as_secs()).map_err(|_| ())
}

fn run_check_error(path: &Path) -> ExitCode {
    let mut bytes = Vec::new();
    let result = File::open(path).and_then(|file| {
        file.take((MAX_ERROR_BYTES + 1) as u64)
            .read_to_end(&mut bytes)
    });
    if result.is_err() {
        eprintln!("cannot read error envelope");
        return ExitCode::from(66);
    }
    match ErrorEnvelope::parse(&bytes) {
        Ok(_) => {
            println!("error envelope valid; no configuration activated");
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("{error}");
            ExitCode::from(65)
        }
    }
}

fn run_verify_snapshot(snapshot_path: &Path, trust_path: &Path, deployment_id: &str) -> ExitCode {
    let Ok(now_secs) = current_unix_secs() else {
        eprintln!("system clock unavailable");
        return ExitCode::from(70);
    };
    let Ok(trust_bytes) = read_bounded_no_symlink(trust_path, MAX_TRUST_BYTES) else {
        eprintln!("cannot read trust store");
        return ExitCode::from(66);
    };
    let Ok(snapshot_bytes) = read_bounded_no_symlink(snapshot_path, MAX_ARTIFACT_BYTES) else {
        eprintln!("cannot read snapshot artifact");
        return ExitCode::from(66);
    };
    let trust = match TrustStore::from_trust_file(&trust_bytes, now_secs) {
        Ok(store) => store,
        Err(err) => {
            eprintln!("trust verification failed: {}", err.code());
            return ExitCode::from(65);
        }
    };
    match verify_snapshot(&snapshot_bytes, &trust, deployment_id, 0, now_secs) {
        Ok(env) => {
            println!("snapshot valid; generation={}", env.generation);
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("snapshot verification failed: {}", err.code());
            ExitCode::from(65)
        }
    }
}

fn main() -> ExitCode {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() == 2 && args[0] == "check-error" {
        return run_check_error(Path::new(&args[1]));
    }
    if args.len() == 4 && args[0] == "verify-snapshot" {
        let Some(deployment_id) = args[3].to_str() else {
            eprintln!("invalid deployment identifier");
            return ExitCode::from(64);
        };
        return run_verify_snapshot(Path::new(&args[1]), Path::new(&args[2]), deployment_id);
    }
    eprintln!(
        "usage: config-agent check-error <path> | verify-snapshot <snapshot-path> <trust-file> <deployment-id>"
    );
    ExitCode::from(64)
}
