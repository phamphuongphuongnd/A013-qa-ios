# Rebuilds the synthetic test voices (Windows System.Speech, no real people). Run from any folder:
#   powershell -NoProfile -File make-tts.ps1
# Output: <voice>_<sentence>.wav, 44.1 kHz 16-bit mono, + sentences.txt (reference text for WER).
Add-Type -AssemblyName System.Speech
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$sentences = [ordered]@{
  's1' = 'my friend sent me a funny message this morning and we laughed about it all day long before we went to the park to play with the dog and eat some ice cream'
  's2' = 'please call me back when you get home tonight because i left the keys on the kitchen table next to the water so do not forget to bring them when you come over'
}
$voices = [ordered]@{ 'male' = 'Microsoft David Desktop'; 'female' = 'Microsoft Zira Desktop' }
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(44100, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$lines = @()
foreach ($v in $voices.Keys) {
  foreach ($k in $sentences.Keys) {
    $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
    $s.SelectVoice($voices[$v])
    $s.Rate = -2
    $out = Join-Path $dir ("{0}_{1}.wav" -f $v, $k)
    $s.SetOutputToWaveFile($out, $fmt)
    $s.Speak($sentences[$k])
    $s.Dispose()
    $lines += ("{0}_{1}`t{2}" -f $v, $k, $sentences[$k])
  }
}
$lines | Set-Content -Encoding ascii (Join-Path $dir 'sentences.txt')
