Pod::Spec.new do |s|
  s.name           = 'WarbleAudioIo'
  s.version        = '1.0.0'
  s.summary        = 'Warblebox audio in/out'
  s.description    = 'Warblebox: microphone recording to WAV, import of audio files and video sound tracks, AAC M4A encode, file player, Save to Files'
  s.author         = 'Warblebox'
  s.homepage       = 'https://example.invalid/warblebox'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.swift_version  = '5.9'
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'UIKit', 'UniformTypeIdentifiers'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '**/*.{h,m,swift}'
end
