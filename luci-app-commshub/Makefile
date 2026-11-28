# Comms Hub - Turns a GL.iNet / OpenWrt router into a neighborhood emergency hub: an open, filtered Wi-Fi network for texting, calling and email, with a cached local information page.
# Drop this directory into an OpenWrt/LuCI feed (feeds/luci/applications/)
# or build a standalone .ipk with scripts/build-ipk.sh.
#
# SPDX-License-Identifier: MIT

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-commshub
PKG_VERSION:=0.1.0
PKG_RELEASE:=1
PKG_LICENSE:=MIT

LUCI_TITLE:=Comms Hub - Turns a GL.iNet / OpenWrt router into a neighborhood emergency hub: an open, filtered Wi-Fi network for texting, calling and email, with a cached local information page.
LUCI_DEPENDS:=+luci-base
LUCI_PKGARCH:=all

define Package/luci-app-commshub/conffiles
/etc/config/commshub
/etc/config/commshub_auth
endef

include ../../luci.mk

# call BuildPackage - OpenWrt buildroot signature
