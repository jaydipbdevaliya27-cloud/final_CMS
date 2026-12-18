Set objShell = CreateObject("WScript.Shell")
Set objFSO = CreateObject("Scripting.FileSystemObject")
scriptDir = objFSO.GetParentFolderName(WScript.ScriptFullName)
repoDir = objFSO.GetParentFolderName(scriptDir)
launchScript = objFSO.BuildPath(scriptDir, "launch-clinic.mjs")
extraArgs = ""
If WScript.Arguments.Count > 0 Then
  extraArgs = " " & WScript.Arguments(0)
End If
objShell.CurrentDirectory = repoDir
objShell.Run "node """ & launchScript & """" & extraArgs, 0, False
