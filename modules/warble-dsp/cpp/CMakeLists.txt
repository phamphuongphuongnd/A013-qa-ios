cmake_minimum_required(VERSION 3.18)
project(warble_dsp CXX)

# Shared by Android (android/CMakeLists.txt adds this directory) and the CLI builds (measurements, golden test).
# iOS compiles the same sources through ios/WarbleDsp.podspec.
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
	set(CMAKE_BUILD_TYPE Release)
endif()

# Header-only Signalsmith, vendored (no FetchContent). No SIGNALSMITH_USE_ACCELERATE on Apple: the same FFT code runs
# everywhere, so the golden file holds on every platform.
add_library(warble_core STATIC
	${CMAKE_CURRENT_LIST_DIR}/warble.cpp
	${CMAKE_CURRENT_LIST_DIR}/engine.cpp)
target_include_directories(warble_core PUBLIC
	${CMAKE_CURRENT_LIST_DIR}
	${CMAKE_CURRENT_LIST_DIR}/third_party/signalsmith-stretch/include
	${CMAKE_CURRENT_LIST_DIR}/third_party/signalsmith-linear/include)
target_compile_options(warble_core PRIVATE -O3 -ffp-contract=off -fvisibility=hidden)
find_package(Threads REQUIRED)
target_link_libraries(warble_core PUBLIC Threads::Threads)
set_target_properties(warble_core PROPERTIES POSITION_INDEPENDENT_CODE ON)

option(WARBLE_BUILD_CLI "build warble-cli" ON)
if(WARBLE_BUILD_CLI)
	add_executable(warble-cli ${CMAKE_CURRENT_LIST_DIR}/tools/warble_cli.cpp)
	target_link_libraries(warble-cli PRIVATE warble_core)
	target_compile_options(warble-cli PRIVATE -O2 -ffp-contract=off)
	if(ANDROID)
		target_link_options(warble-cli PRIVATE -static-libstdc++)
	endif()
endif()
