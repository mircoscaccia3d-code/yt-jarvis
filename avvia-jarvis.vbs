' Avvia JARVIS YT in background su http://127.0.0.1:3000 e apre il browser quando e' pronto
' Usa solo Node.js e i file dentro la chiavetta (cartella dello script), non quelli del computer
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
project = fso.GetParentFolderName(WScript.ScriptFullName)
url = "http://127.0.0.1:3000"

Function SiteReady()
    SiteReady = False
    On Error Resume Next
    Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
    http.setTimeouts 1000, 1000, 1000, 1000
    http.Open "GET", url, False
    http.Send
    If Err.Number = 0 Then
        If http.Status = 200 Then SiteReady = True
    End If
    Err.Clear
End Function

' Se il sito e' gia' acceso non avvio un secondo server: apro solo il browser.
If Not SiteReady() Then
    shell.CurrentDirectory = project
    ' Avvio Next direttamente con il Node della chiavetta (niente npm, che userebbe il Node del computer)
    shell.Run "cmd /c tools\node\node.exe node_modules\next\dist\bin\next start -H 127.0.0.1 -p 3000 >> jarvis.log 2>&1", 0, False

    ' Aspetta che il sito risponda (max 90 secondi)
    For i = 1 To 90
        WScript.Sleep 1000
        If SiteReady() Then Exit For
    Next
End If

' Apre il sito nel browser predefinito
If SiteReady() Then
    CreateObject("Shell.Application").ShellExecute url
End If
