cmake_minimum_required(VERSION 3.18)
project(warble_dsp CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
	set(CMAKE_BUILD_TYPE Release)
endif()

set(WARBLE_THIRD_PARTY ${CMAKE_CURRENT_LIST_DIR}/../third_party)

# Core: one static library, header-only Signalsmith (vendored, no FetchContent).
# No SIGNALSMITH_USE_ACCELERATE on Apple: the same FFT code runs everywhere, so golden WAVs can be compared.
add_library(warble_core STATIC ${CMAKE_CURRENT_LIST_DIR}/warble.cpp)
target_include_directories(warble_core PUBLIC
	${CMAKE_CURRENT_LIST_DIR}
	${WARBLE_THIRD_PARTY}/signalsmith-stretch/include
	${WARBLE_THIRD_PARTY}/signalsmith-linear/include)
target_compile_options(warble_core PRIVATE -O3 -ffp-contract=off)
find_package(Threads REQUIRED)
target_link_libraries(warble_core PUBLIC Threads::Threads)
set_target_properties(warble_core PROPERTIES POSITION_INDEPENDENT_CODE ON)

option(WARBLE_BUILD_CLI "build warble-cli" ON)
if(WARBLE_BUILD_CLI)
	add_executable(warble-cli ${CMAKE_CURRENT_LIST_DIR}/harness/main.cpp)
	target_link_libraries(warble-cli PRIVATE warble_core)
	if(ANDROID)
		target_link_options(warble-cli PRIVATE -static-libstdc++)
	endif()
endif()
