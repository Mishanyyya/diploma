using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("xMail")]
[assembly: AssemblyProduct("xMail")]
[assembly: AssemblyVersion("0.2.0.0")]

static class XMailLauncher {
    [STAThread]
    static int Main(string[] args) {
        try {
            var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "xMail", "versions");
            var version = Path.Combine(root, "0.2.0-" + Build.Id);
            if (!Directory.Exists(version)) {
                Directory.CreateDirectory(root);
                var staging = Path.Combine(root, Guid.NewGuid().ToString("N"));
                using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("xMail.zip"))
                using (var archive = new ZipArchive(stream, ZipArchiveMode.Read)) {
                    archive.ExtractToDirectory(staging);
                }
                try { Directory.Move(staging,version); }
                catch (IOException) { if (!Directory.Exists(version)) throw; }
            }
            var runtime = Path.Combine(version, "dist", "desktop-runtime", "electron.exe");
            var desktop = Path.Combine(version, "desktop");
            var options = new ProcessStartInfo(runtime) {
                UseShellExecute=false, WorkingDirectory=version,
                Arguments="\"" + desktop + "\"" + (Array.IndexOf(args,"--demo")>=0 ? " --demo" : "")
            };
            Process.Start(options);
            return 0;
        } catch (Exception ex) {
            MessageBox.Show("Не удалось запустить xMail.\n"+ex.Message, "xMail", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
