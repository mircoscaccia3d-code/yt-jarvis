' Avvia JARVIS YT in background su http://127.0.0.1:3000 e apre il browser quando e' pronto
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
project = fso.GetParentFolderName(WScript.ScriptFullName)
url = "http://127.0.0.1:3000"
shell.CurrentDirectory = project
shell.Run "cmd /c npm run start -- -H 127.0.0.1 -p 3000 >> """ & project & "\jarvis.log"" 2>&1", 0, False

' Aspetta che il sito risponda (max 90 secondi)
ready = False
For i = 1 To 90
    WScript.Sleep 1000
    On Error Resume Next
    Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
    http.setTimeouts 1000, 1000, 1000, 1000
    http.Open "GET", url, False
    http.Send
    If Err.Number = 0 Then
        If http.Status = 200 Then ready = True
    End If
    Err.Clear
    On Error GoTo 0
    If ready Then Exit For
Next

' Apre il sito nel browser predefinito
If ready Then
    CreateObject("Shell.Application").ShellExecute url
End If
