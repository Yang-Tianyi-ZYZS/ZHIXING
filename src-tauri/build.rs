fn main() {
    tauri_build::build();

    // Tauri already supplies the application's Windows manifest. Some recent
    // MinGW-w64 GCC builds also link a second one, producing a corrupt .rsrc.
    if std::env::var("TARGET").as_deref() == Ok("x86_64-pc-windows-gnu") {
        let Ok(specs) = std::process::Command::new("gcc").arg("-dumpspecs").output() else {
            return;
        };
        let contents = String::from_utf8_lossy(&specs.stdout);
        let Some(end) = contents
            .split_once("*endfile:")
            .and_then(|(_, rest)| rest.trim_start().lines().next())
        else {
            return;
        };
        let extra = "%{!shared:%:if-exists(default-manifest.o%s)}";
        if end.contains(extra) {
            let out =
                std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("tauri.specs");
            std::fs::write(&out, format!("*endfile:\n{}\n\n", end.replace(extra, ""))).unwrap();
            println!("cargo:rustc-link-arg=-specs={}", out.display());
        }
    }
}
