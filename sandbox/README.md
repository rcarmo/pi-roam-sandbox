# Sandbox gateway

Open the sandbox URL to sign in as the machine owner. After you sign out, select **Open Pi Roam** to sign in again.

This plugin requires the gateway in the Pi Roam sandbox image. In open mode anyone who can reach the gateway gets owner access. With the optional Caddy configuration only devices with a trusted client certificate can reach it. Every admitted device uses the same Pi owner. To exclude a device, block it at the proxy and end its Pi sign-ins.
