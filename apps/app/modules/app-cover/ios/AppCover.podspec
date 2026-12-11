Pod::Spec.new do |s|
  s.name           = 'AppCover'
  s.version        = '1.0.0'
  s.summary        = "Studienbuch's cover for the app switcher's picture while the app lock is on"
  s.license        = 'BUSL-1.1'
  s.author         = 'Studienbuch'
  s.homepage       = 'https://studienbuch.app'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
end
