using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

namespace DriveTreeLauncher
{
    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string electronExe = Path.Combine(baseDir, "node_modules", "electron", "dist", "electron.exe");
            string mainJs = Path.Combine(baseDir, "dist-electron", "main.js");
            string indexHtml = Path.Combine(baseDir, "dist", "index.html");

            if (!File.Exists(electronExe))
            {
                MessageBox.Show(
                    "未找到 Electron 运行环境：\n" + electronExe + "\n\n请先在项目目录执行 npm install。",
                    "DriveTree 启动失败",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return;
            }

            if (!File.Exists(mainJs) || !File.Exists(indexHtml))
            {
                MessageBox.Show(
                    "未找到已构建的应用产物（dist-electron/main.js 或 dist/index.html）。\n\n请先在项目目录执行 npm run build。",
                    "DriveTree 尚未构建",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            try
            {
                var startInfo = new ProcessStartInfo
                {
                    FileName = electronExe,
                    Arguments = ".",
                    WorkingDirectory = baseDir,
                    UseShellExecute = false,
                    CreateNoWindow = true
                };
                startInfo.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");

                Process.Start(startInfo);
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "启动 DriveTree 失败：\n" + ex.Message,
                    "DriveTree 错误",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
            }
        }
    }
}
