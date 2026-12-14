' 本地 K 歌启动器：清除干扰环境变量、禁用有问题的 GPU 进程后，无黑框启动应用。
Set ws = CreateObject("WScript.Shell")
On Error Resume Next
ws.Environment("PROCESS").Item("ELECTRON_RUN_AS_NODE") = ""
On Error GoTo 0

projectDir = "C:\Users\cx\WorkBuddy\2026-12-07-14-28-57"
electronExe = projectDir & "\node_modules\electron\dist\electron.exe"

' --no-sandbox --disable-gpu：规避本机 GPU 进程崩溃导致应用启动即退出
' 第二个参数 0 = 隐藏窗口启动（不显示 cmd 黑框）
cmdLine = """" & electronExe & """ """ & projectDir & """ --no-sandbox --disable-gpu"
ws.Run cmdLine, 0, False
