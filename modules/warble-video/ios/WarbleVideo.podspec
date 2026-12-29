Pod::Spec.new do |s|
  s.name           = 'WarbleVideo'
  s.version        = '1.0.0'
  s.summary        = 'Warblebox sound-wave video'
  s.description    = 'Clip audio (WAV / M4A) to MP4 H.264 720x1280 30 fps + AAC 128 kbps with AVAssetWriter + CoreGraphics'
  s.author         = 'Warblebox'
  s.homepage       = 'https://example.invalid/warblebox'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.swift_version  = '5.9'
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'CoreMedia', 'CoreVideo', 'CoreGraphics', 'CoreText', 'UIKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '**/*.{h,m,swift}'
  # Figtree (OFL, ../FONT-LICENSE-OFL.txt) for the title, voice pill and watermark drawn into the video.
  s.resource_bundles = { 'WarbleVideoFonts' => ['fonts/*.ttf'] }
end
