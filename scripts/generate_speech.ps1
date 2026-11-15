param (
    [string]$OutputFile = "D:\Transcribe\temp_speech.wav",
    [string]$Text = "Welcome to ClipCaption. Build viral videos in minutes."
)

Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.SetOutputToWaveFile($OutputFile)
$synth.Speak($Text)
$synth.Dispose()
Write-Output "SUCCESS: $OutputFile"
