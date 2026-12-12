#
# clamav config files
#

install(
    FILES
        ${CMAKE_CURRENT_SOURCE_DIR}/guardd.conf.sample
    DESTINATION
        ${APP_CONFIG_DIRECTORY}/conf_examples
    COMPONENT programs)

install(
    FILES
        ${CMAKE_CURRENT_SOURCE_DIR}/guard-update.conf.sample
    DESTINATION
        ${APP_CONFIG_DIRECTORY}/conf_examples
    COMPONENT programs)
