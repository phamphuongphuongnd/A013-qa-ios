cmake_minimum_required(VERSION 3.18)
project(warbledsp CXX)
set(WARBLE_BUILD_CLI OFF CACHE BOOL "" FORCE)
add_subdirectory(${CMAKE_CURRENT_LIST_DIR}/../cpp ${CMAKE_BINARY_DIR}/warble_core)
add_library(warbledsp SHARED src/main/cpp/jni.cpp)
target_link_libraries(warbledsp PRIVATE warble_core log)
target_compile_options(warbledsp PRIVATE -O2 -fvisibility=hidden)
# Google Play: native libraries must work on 16 KB page devices (NDK 27 still defaults to 4 KB).
target_link_options(warbledsp PRIVATE "-Wl,-z,max-page-size=16384" "-Wl,--gc-sections" "-Wl,-s")
