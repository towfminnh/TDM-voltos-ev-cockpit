################################################################################
#
# voltos-core
#
################################################################################

VOLTOS_CORE_VERSION = 1.0.0
VOLTOS_CORE_SITE = $(BR2_EXTERNAL_VOLTOS_PATH)/../../core-cpp
VOLTOS_CORE_SITE_METHOD = local
VOLTOS_CORE_LICENSE = Proprietary
VOLTOS_CORE_DEPENDENCIES = openssl

VOLTOS_CORE_CONF_OPTS = \
	-DCMAKE_BUILD_TYPE=Release \
	-DBUILD_TESTING=OFF

define VOLTOS_CORE_INSTALL_CONFIG
	$(INSTALL) -d -m 0755 $(TARGET_DIR)/etc/voltos
	$(INSTALL) -D -m 0644 $(BR2_EXTERNAL_VOLTOS_PATH)/../../config/vehicle_profile.json \
		$(TARGET_DIR)/etc/voltos/vehicle_profile.json
	$(INSTALL) -D -m 0644 $(BR2_EXTERNAL_VOLTOS_PATH)/../../config/vehicle_profile.sha256 \
		$(TARGET_DIR)/etc/voltos/vehicle_profile.sha256
	$(INSTALL) -D -m 0644 $(BR2_EXTERNAL_VOLTOS_PATH)/../../config/vehicle_registry.json \
		$(TARGET_DIR)/etc/voltos/vehicle_registry.json
endef

VOLTOS_CORE_POST_INSTALL_TARGET_HOOKS += VOLTOS_CORE_INSTALL_CONFIG

define VOLTOS_CORE_INSTALL_INIT_SYSTEMD
	$(INSTALL) -D -m 0644 $(BR2_EXTERNAL_VOLTOS_PATH)/../systemd/voltos-core.service \
		$(TARGET_DIR)/usr/lib/systemd/system/voltos-core.service
endef

$(eval $(cmake-package))
