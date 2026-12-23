Set objShell = CreateObject("WScript.Shell")
Set objFSO = CreateObject("Scripting.FileSystemObject")
scriptDir = objFSO.GetParentFolderName(WScript.ScriptFullName)
repoDir = objFSO.GetParentFolderName(scriptDir)
batScript = objFSO.BuildPath(scriptDir, "start-medicure-pwa.bat")
extraArgs = ""
If WScript.Arguments.Count > 0 Then
  For i = 0 To WScript.Arguments.Count - 1
    extraArgs = extraArgs & " " & WScript.Arguments(i)
  Next
End If
objShell.CurrentDirectory = repoDir
objShell.Run "cmd.exe /c """"" & batScript & """" & extraArgs & """", 0, False
