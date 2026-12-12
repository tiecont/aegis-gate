//! Edge data-plane entrypoint. Preserves offline foundation checks and starts authenticated runtime via `--config`.
use edge_server::{config::RuntimeConfig, runtime::EdgeRuntime};
use policy_engine::BootstrapGate;
use std::{path::Path, process::ExitCode};

async fn run_with_config(config_path: &Path) -> ExitCode {
    let Ok(cfg) = RuntimeConfig::load_from_path(config_path) else {
        eprintln!("edge runtime configuration rejected");
        return ExitCode::from(78);
    };
    let Ok(runtime) = EdgeRuntime::start(cfg).await else {
        eprintln!("edge runtime startup failed (details redacted)");
        return ExitCode::from(78);
    };
    let mut term = match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
        Ok(sig) => sig,
        Err(_) => {
            runtime.shutdown().await;
            return ExitCode::from(78);
        }
    };
    tokio::select! {
        _ = term.recv() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
    runtime.shutdown().await;
    ExitCode::SUCCESS
}

fn main() -> ExitCode {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() == 1 && args[0] == "--check" {
        let gate = BootstrapGate;
        println!(
            "{{\"component\":\"edge-server\",\"ready\":{},\"mode\":\"offline-foundation\"}}",
            gate.readiness()
        );
        return ExitCode::SUCCESS;
    }
    if args.len() == 2 && args[0] == "--config" {
        let Ok(rt) = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
        else {
            eprintln!("edge runtime initialization failed");
            return ExitCode::from(78);
        };
        return rt.block_on(run_with_config(Path::new(&args[1])));
    }
    eprintln!(
        "edge runtime is unavailable until signed configuration gates pass; use --check for offline diagnostics or --config <path>"
    );
    ExitCode::from(78)
}
