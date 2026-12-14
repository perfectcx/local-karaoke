' 本地 K 歌启动器：清除可能干扰 Electron 的环境变量后，无黑框启动应用。
Set ws = CreateObject("WScript.Shell")
On Error Resume Next
ws.Environment("PROCESS").Item("ELECTRON_RUN_AS_NODE") = ""
On Error GoTo 0

projectDir = "C:\Users\cx\WorkBuddy\2026-12-07-14-28-57"
electronExe = projectDir & "\node_modules\electron\dist\electron.exe"

' 第二个参数 0 = 隐藏窗口启动（不显示 cmd 黑框）
ws.Run """" & electronExe & """ """ & projectDir & """", 0, False
