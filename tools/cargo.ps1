# Run Cargo with the installed Windows SDK. Environment changes stay in this process.
# Prefer a regular MSVC setup; rust-lld can also link the existing VS runtime libraries.
$ErrorActionPreference = 'Stop'
$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
$env:PATH = "$cargoBin;$env:PATH"
if (-not (Get-Command link.exe -ErrorAction SilentlyContinue)) {
    $vsRoot = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio'
    $runtime = Get-ChildItem $vsRoot -Recurse -Filter vcruntime.lib -ErrorAction SilentlyContinue | Where-Object { $_.DirectoryName -match '\\lib\\x64$' } | Select-Object -First 1
    $sdkRoot = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10'
    $sdk = Get-ChildItem "$sdkRoot\Lib" -Directory | Sort-Object Name -Descending | Where-Object { Test-Path "$($_.FullName)\um\x64\kernel32.lib" } | Select-Object -First 1
    if ($runtime -and $sdk) {
        $sysroot = & rustc --print sysroot
        $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = Join-Path $sysroot 'lib\rustlib\x86_64-pc-windows-msvc\bin\rust-lld.exe'
        $env:LIB = "$($runtime.DirectoryName);$($sdk.FullName)\um\x64;$($sdk.FullName)\ucrt\x64;$env:LIB"
        $env:PATH = "$sdkRoot\bin\$($sdk.Name)\x64;$env:PATH"
    }
}
if ($args.Count -gt 0 -and $args[0] -eq 'tauri') {
    $tauriArgs = @($args | Select-Object -Skip 1)
    & npm.cmd run tauri -- @tauriArgs
} else {
    & cargo @args
}
exit $LASTEXITCODE
