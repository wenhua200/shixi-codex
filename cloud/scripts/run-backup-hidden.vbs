Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
cmd = """C:\Program Files\nodejs\node.exe"" """ & scriptDir & "\backup-d1.mjs"" --daily"
shell.Run cmd, 0, False
