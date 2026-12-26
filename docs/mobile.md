# Herdr Kit on a phone

English · [Русский](mobile.ru.md)

One VPS serves the web app. Each computer opens an SSH connection to it. Your phone needs only a browser and the computer's access key. An agent keeps working on its computer when you close the app.

## Quick start on your own VPS

This example uses a Linux VPS with systemd, nginx and a DNS name pointing to the server. Replace `kit.example.org` throughout and `user` with your SSH login. Have a valid TLS certificate for the name ready. The [nginx template](../mobile/nginx.conf) expects `fullchain.pem` and `privkey.pem` under `/etc/letsencrypt/live/kit.example.org/`. Adjust both paths before installing the template if needed.

Use a VPS you trust. It terminates HTTPS and can see messages, files and keys. Anyone with a computer's key can instruct its agents. Keep ports 8741 and 18740 on loopback. Only SSH and the public HTTPS port need to be reachable for this setup.

### 1. Get the mobile app

Install Git, Node.js 24.2+ and npm on the VPS and each computer. Run these commands once on each machine in a directory you can write to. The desktop installer does not include the PWA. If the engine runs in WSL, run the computer commands in the same Linux distribution.

```sh
git clone --depth 1 --branch main https://github.com/KirillSachkov/herdr-kit.git kit-phone
cd kit-phone
npm ci --ignore-scripts --prefix mobile
```

### 2. Start the gateway on the VPS

Run the following on the VPS as your regular SSH user from the new `kit-phone` directory. Keep this shell open for the nginx step. These commands create a user service called `kit-phone` and allow it to run after logout. If you have an older reverse tunnel on port 8741, stop it first.

```sh
DOMAIN=kit.example.org
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/kit-phone.service <<EOF
[Unit]
Description=Herdr Kit mobile gateway

[Service]
WorkingDirectory=$PWD/mobile
ExecStart=$(command -v node) hub.js https://$DOMAIN:8743
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
UMask=0077

[Install]
WantedBy=default.target
EOF
sudo loginctl enable-linger "$(id -un)"
systemctl --user daemon-reload
systemctl --user enable --now kit-phone
systemctl --user is-active kit-phone
curl --retry 5 --retry-connrefused -fsS http://127.0.0.1:8741/ -H "Host: $DOMAIN:8743" -o /dev/null
```

Look for `active`. The last command checks the web app locally. If it fails, run `journalctl --user -u kit-phone -n 40 --no-pager`. The service records the absolute path to Node. If that path changes, repeat this step and run `systemctl --user restart kit-phone`.

### 3. Publish the app over HTTPS

The following creates `/etc/nginx/conf.d/kit-phone.conf`. Check for an existing file or another listener on 8743 first. Allow TCP 8743 in the host and provider firewalls. If you use UFW, run `sudo ufw allow 8743/tcp`.

```sh
sed "s/shop\.example/$DOMAIN/g" mobile/nginx.conf | sudo tee /etc/nginx/conf.d/kit-phone.conf >/dev/null
sudo nginx -t && sudo systemctl reload nginx
curl -fsS "https://$DOMAIN:8743/" -o /dev/null && echo OK
```

When you see `OK`, open the same URL on your phone. The sign-in screen should appear even with all computers offline. If the page loads but pairing fails, check the WebSocket upgrade from the same shell.

```sh
curl -isS --no-buffer --http1.1 --max-time 3 "https://$DOMAIN:8743/socket" \
  -H "Origin: https://$DOMAIN:8743" -H 'Connection: Upgrade' \
  -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
  -H "Sec-WebSocket-Key: $(openssl rand -base64 16)"
```

Expect `101 Switching Protocols`. A timeout after that line is normal for this three-second check. If you see `502`, check the gateway. For `403` or a closed connection, check that nginx forwards the original host including the port and preserves the upgrade headers.

### 4. Connect a computer

Start Herdr Kit and open your first thread. From that computer check `ssh user@kit.example.org` and verify the host key. Exit the SSH session. The connector needs key authentication without a password prompt and permission to forward to `127.0.0.1:18740` on the VPS.

From the computer's `kit-phone` directory run the following in a terminal. You can substitute your SSH alias for `user@kit.example.org` and choose a different name for `Laptop`. The HTTPS address must match the service exactly, without a trailing slash.

```sh
node mobile/computer.js user@kit.example.org https://kit.example.org:8743 Laptop
```

Leave this process running. It prints the path to `~/.local/share/herdr-mobile/access.txt`. The first line is the address and the second is this computer's key. On Linux, WSL and macOS, run `cat ~/.local/share/herdr-mobile/access.txt` in another terminal.

### 5. Pair the phone

Open the address in the phone browser. Add it to the home screen from the browser menu or the Share menu, then open the new icon and enter the key. Check that the computer appears online in **Feed**. Send a message in a test thread and check it on the computer.

For each additional computer repeat steps 1 and 4 there, then choose **Feed → Pair computer** on the phone. Each computer generates its own key. Do not copy the first computer's access file.

## When something changes

- **Offline.** Keep the computer awake with Herdr Kit and the connector running. The connector retries after a network interruption. After a reboot, run the command in step 4 again. If pairing fails, check that `ssh -o BatchMode=yes user@kit.example.org true` succeeds and that the key belongs to that computer.
- **Lost phone.** Stop the connector on each affected computer, move its access file to a private backup, then restart it. Pair trusted phones with the new key. Signing out only forgets keys on the current phone.
- **Update.** Run `git pull --ff-only` and `npm ci --ignore-scripts --prefix mobile` in each checkout. On the VPS run `systemctl --user restart kit-phone`. Restart each connector and reload the app.
- **Local preview.** Run `node mobile/server.js` on a computer and open `http://localhost:8741` there. This uses a separate temporary key. Run `npm test --prefix mobile` for the bridge tests.

## Feed and computers

The feed shows questions, connected computers and running tasks. Tap a computer to see its open threads grouped by project. The dots menu lets you rename the computer on this phone or forget its key. A computer stays in the list while offline. Other computers keep working.

Use **Projects** to browse folders across computers, **Threads** for all open chats and **Activity** for work in progress, questions and failures. Search matches computer, project, agent, title and latest reply. The plus button next to search starts a thread in an existing folder with its agent and model. Start the first chat on each computer in Herdr.

In a thread, expand work steps, copy a reply, answer questions or stop the agent. Tap the model name below the message field to search the current agent’s models on that computer. Select a model for the next message. This changes the same thread on the desktop. If another agent is due to take over, the list belongs to that agent. Some agents choose their own model and provide no list.

The same menu shows **Effort** and **Speed** when the model offers them. Tap a level to apply it to this thread on both devices. A lightning bolt marks accelerated replies. They may use up limits sooner or cost extra credits. Choose **Standard** to switch back. Update the connector on each computer to see these options.

To attach a file, tap the plus in the message field, choose one file up to 25 MB and add a message. The percentage shows how much the computer has received. A complete upload is saved under `pasted` in the Kit state folder. If the connection drops, check the thread before sending again. A retry starts the upload from the beginning. Update the VPS and the connector on each computer to use these features.

Agent replies show Markdown headings, lists, quotes, links, tables and code. Swipe sideways inside a wide table or code block to see the rest. Copy keeps the original Markdown.

Tap the shield below the message field to change permissions for this thread. The choices depend on the next agent. Full access lets the agent run commands without confirmation.

Context shows how much of the context window is in use. Left shows the smallest percentage remaining across plan limits. Tap the percentages for token counts, individual limits and reset times. Missing context is hidden and a dash indicates an unknown balance.

Tap an action to read its command and output. The work heading shows elapsed time and errors. Tap it to collapse the steps and keep the reply visible. Update the VPS service and the connector on each computer.

## Appearance

**Match desktop** follows the selected computer's palette. The feed uses the first online computer with a palette. Before the first sync the phone uses its own appearance. Custom JSON themes supply their colors. Built-in themes without palette files use Graphite or Paper as a base.

The sliders at the top right let you follow the phone instead or choose Graphite, Paper or Catppuccin Mocha. The choice stays on this device.
