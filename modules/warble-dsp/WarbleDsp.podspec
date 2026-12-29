require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

# At the module root (expo-module.config.json apple.podspecPath) so the shared C++ core in cpp/ is inside the pod.
Pod::Spec.new do |s|
  s.name           = 'WarbleDsp'
  s.version        = package['version']
  s.summary        = package['description']
  s.description    = package['description']
  s.license        = 'UNLICENSED'
  s.author         = 'Warblebox'
  s.homepage       = 'https://example.invalid/warblebox'
  # ExpoModulesCore needs 16.4: a lower pod target makes Swift refuse to import it.
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = 'ios/**/*.swift', 'cpp/engine.h', 'cpp/engine.cpp', 'cpp/warble.h', 'cpp/warble.cpp'
  # engine.h is plain C: the only header in the module's umbrella, which is how the Swift files see wb_* functions.
  s.public_header_files = 'cpp/engine.h'
  s.private_header_files = 'cpp/warble.h'
  s.preserve_paths = 'cpp/third_party/**/*'
  s.frameworks = 'AVFoundation'
  s.libraries = 'c++'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++17',
    'HEADER_SEARCH_PATHS' => '"$(PODS_TARGET_SRCROOT)/cpp" "$(PODS_TARGET_SRCROOT)/cpp/third_party/signalsmith-stretch/include" "$(PODS_TARGET_SRCROOT)/cpp/third_party/signalsmith-linear/include"',
    # Same flags as Android (golden file holds on both); the DSP is far too slow unoptimised, so Debug gets -O3 as well.
    'GCC_OPTIMIZATION_LEVEL' => '3',
    'OTHER_CPLUSPLUSFLAGS' => '$(inherited) -ffp-contract=off',
    'SWIFT_OPTIMIZATION_LEVEL' => '-O'
  }
end
