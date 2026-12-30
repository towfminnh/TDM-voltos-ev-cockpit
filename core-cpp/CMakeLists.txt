cmake_minimum_required(VERSION 3.20)
project(voltos_core VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(OpenSSL REQUIRED)
find_package(Threads REQUIRED)

add_library(voltos_core_lib STATIC
    src/can_protocol.cpp
    src/can_transport.cpp
    src/compliance_guard.cpp
    src/auth_manager.cpp
    src/watchdog.cpp
    src/vehicle_state.cpp
    src/http_ws_server.cpp
)

target_include_directories(voltos_core_lib PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/src
)

target_compile_options(voltos_core_lib PRIVATE
    -Wall
    -Wextra
    -Wpedantic
)

target_link_libraries(voltos_core_lib PUBLIC
    OpenSSL::Crypto
    Threads::Threads
)

add_executable(voltos_core
    src/main.cpp
)

target_compile_options(voltos_core PRIVATE
    -Wall
    -Wextra
    -Wpedantic
)

target_link_libraries(voltos_core PRIVATE
    voltos_core_lib
)

include(CTest)
if(BUILD_TESTING)
    add_executable(test_voltos_core
        tests/test_voltos_core.cpp
    )
    target_compile_options(test_voltos_core PRIVATE
        -Wall
        -Wextra
        -Wpedantic
    )
    target_compile_definitions(test_voltos_core PRIVATE
        VOLTOS_CONFIG_DIR="${CMAKE_CURRENT_SOURCE_DIR}/../config"
    )
    target_link_libraries(test_voltos_core PRIVATE
        voltos_core_lib
    )
    add_test(NAME voltos_core_unit_and_integration_tests COMMAND test_voltos_core)
endif()

install(TARGETS voltos_core RUNTIME DESTINATION bin)
