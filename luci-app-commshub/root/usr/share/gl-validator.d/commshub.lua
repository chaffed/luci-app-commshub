-- Comms Hub for the GL.iNet admin panel (luci-app-commshub).
-- The panel checks every string argument against a default pattern (only
-- letters, digits and " .-_:#/") unless this file says otherwise.
-- set_config checks its own arguments (/usr/lib/oui-httpd/rpc/commshub),
-- so a network name may hold an apostrophe, a comma or an accent.
-- SPDX-License-Identifier: MIT
return { set_config = true }
