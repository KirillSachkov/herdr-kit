# Herdr Kit on a phone

English · [Русский](mobile.ru.md)

Open the same threads on your computer and phone. The agents keep running on the computer when you close the browser. The phone needs a modern browser. Your computer needs to be awake, with Herdr Kit running and connected to your own VPS.

## Pair a phone

1. Click the phone at the bottom of the Herdr Kit sidebar. Turn on **Mobile access**. If it asks for a server, set up your VPS below first.
2. On the sign-in page tap **Scan QR code**, allow camera access and point it at the code in Herdr Kit. You can also use the phone’s regular camera. For a second phone, click **Pair a phone**. The code works once for ten minutes. **New code** invalidates the previous one.
3. Check that the same six digits appear on both screens. Click **Approve** on the computer only if they match and you made the request. A paired phone can read chats, send messages, set permissions and answer agent questions.
4. In **Feed**, tap your computer and open a project, or tap **Threads** for all open chats. Start the very first thread on the computer.

Bookmark the address or choose **Add to Home Screen** in the browser menu or Share sheet. Some browsers keep separate data for the installed app. If the icon opens the sign-in screen, choose **Pair a phone** on the computer and scan the new QR code inside the app or enter the 16 characters manually. For another computer on the same relay, use **Feed → Pair computer**. Spaces in the code are optional.

The phone reconnects automatically. Turning off **Mobile access** disconnects every phone and cancels the invitation. Turning it back on keeps existing pairings. To remove a lost phone, click **Revoke → Confirm** next to it, even while access is off. Other phones stay paired. **Sign out** on the phone only clears that browser's keys.

## Set up your own VPS once

Use a Linux VPS you trust with systemd, nginx, Git, npm and Node.js 22.18 or newer. Point a DNS name at the server and get a valid, automatically renewed TLS certificate. Replace `kit.example.org` in the examples. The [nginx template](../mobile/nginx.conf) expects `fullchain.pem` and `privkey.pem` under `/etc/letsencrypt/live/kit.example.org/`. Only SSH and the public HTTPS port need to be reachable. Keep 8741 and 18740 on loopback.

The relay delivers the web app. With QR pairing it forwards encrypted chat data. It still sees connection metadata and a compromised server could change the code served to phones. Use a dedicated origin, secure the VPS and keep it up to date. See [security](../SECURITY.md).

### 1. Install the relay

Run on the VPS. The [service](../mobile/herdr-kit-phone.service) uses `/usr/bin/node` and a dedicated account. Adjust the executable if needed. Stop any previous `kit-phone` user service or reverse tunnel using these ports first.

```sh
DOMAIN=kit.example.org
git clone --depth 1 https://github.com/KirillSachkov/herdr-kit.git kit-phone
cd kit-phone
npm ci --ignore-scripts --omit=dev --prefix mobile
sudo useradd --system --no-create-home --user-group --home-dir /nonexistent --shell /usr/sbin/nologin kit-phone
BASE=/opt/herdr-kit-phone
RELEASE="$BASE/releases/$(git rev-parse --short HEAD)"
sudo install -d -m 755 "$RELEASE"
git archive HEAD mobile herdr/mods/kit | sudo tar -x -C "$RELEASE"
sudo cp -R mobile/node_modules "$RELEASE/mobile/"
sudo ln -sfn "$RELEASE" "$BASE/current"
sed "s/shop\.example/$DOMAIN/g" mobile/herdr-kit-phone.service | sudo tee /etc/systemd/system/herdr-kit-phone.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now herdr-kit-phone
sudo systemctl is-active herdr-kit-phone
curl --retry 5 --retry-connrefused -fsS http://127.0.0.1:8741/ -H "Host: $DOMAIN:8743" -o /dev/null
```

Look for `active`. If the local check fails, run `sudo journalctl -u herdr-kit-phone -n 40 --no-pager`.

### 2. Serve the app over HTTPS

In the same shell check that the port and configuration file are free. Allow TCP 8743 through the host and provider firewalls. With UFW, run `sudo ufw allow 8743/tcp`.

```sh
sed "s/shop\.example/$DOMAIN/g" mobile/nginx.conf | sudo tee /etc/nginx/conf.d/herdr-kit-phone.conf >/dev/null
sudo nginx -t && sudo systemctl reload nginx
curl -fsS "https://$DOMAIN:8743/" -o /dev/null && echo OK
```

The sign-in page should now load on a phone even with the computer offline. If pairing fails, check that nginx forwards the original host including the port and supports the WebSocket upgrade on `/socket`.

### 3. Connect the computer

Install Herdr Kit, Node.js 22.18 or newer and OpenSSH on the computer. In WSL use the same distribution as the engine. Verify the server host key first. For an existing SSH alias with passwordless key authentication and forwarding to `127.0.0.1:18740`, click the phone in the sidebar, enter the alias, the exact HTTPS address and a computer name, then **Save and connect**. The desktop installer includes the connector.

For a separate SSH key restricted to just the relay, create a key on the computer. Set up a dedicated unprivileged `kit-link` login on the VPS with key-only access and `socat` at `/usr/bin/socat`. Install only the public key in its `authorized_keys` with this prefix on the same line. The [OpenSSH restrictions](https://man.openbsd.org/sshd.8#AUTHORIZED_KEYS_FILE_FORMAT) disable shell commands and arbitrary forwarding for the key.

```text
restrict,command="/usr/bin/socat STDIO TCP4:127.0.0.1:18740" ssh-ed25519 PUBLIC_KEY
```

Use this command on the computer for the restricted key. The SSH host must already be in `known_hosts`. Use the absolute path of your key. After that use the switch in Herdr Kit.

```sh
~/.local/bin/herdr-kitd mobile configure --stdio kit-link@kit.example.org https://kit.example.org:8743 Laptop "$HOME/.ssh/kit-link"
~/.local/bin/herdr-kitd mobile on
~/.local/bin/herdr-kitd mobile status
```

**Online** means the gateway has registered with the relay. The connector starts with the engine and retries after a network interruption. No terminal window needs to stay open.

## Troubleshooting and updates

- **Camera** – the page reads the code locally. Frames stay on the phone. The camera stops after a scan, on cancel or when the page is hidden. If it is unavailable, check browser permissions or enter the code manually. When upgrading from 0.14.0, change `camera=()` to `camera=(self)` in the site’s `Permissions-Policy` header and reload nginx.
- **Offline** – check the computer, SSH key, relay and certificate. `herdr-kitd mobile status` omits the pairing code. If Node moved, turn access off and on with the new Node on your PATH.
- **New phone or browser** – generate a fresh invitation. The code in the URL fragment is cleared when the page loads. Avoid sharing the QR code, screenshots or the output of `mobile pair` or `mobile show`.
- **Update** – update the desktop normally. On the VPS run `git pull --ff-only`, repeat the install commands from `npm ci` through `ln -sfn` for the new revision, skipping `useradd`. Update the unit and nginx configuration if changed, then `sudo systemctl restart herdr-kit-phone`. Reload the web app.
- **Previous connector** – `node mobile/computer.js` and its persistent access key still work with the updated relay. Stop that process before switching to QR pairing. The desktop switch controls only the built-in connector. An old key grants full mobile access while its old connector runs. The relay can see that traffic.
- **Local preview** – `node mobile/server.js` serves `http://localhost:8741` with a temporary access key. Run `npm test --prefix mobile` to test both connection methods.

## Feed and computers

The feed shows questions, connected computers and running tasks. Tap a computer to see its open threads grouped by project. The dots menu lets you rename the computer on this phone or forget its key. A computer stays in the list while offline. Other computers keep working.

Use **Projects** to browse folders across computers, **Threads** for all open chats and **Activity** for work in progress, questions and failures. Search matches computer, project, agent, title and latest reply. The plus button next to search starts a thread in an existing folder with its agent and model. Start the first chat on each computer in Herdr.

Scroll up to read older messages. The phone loads the next page automatically and keeps your place as the agent writes. Tap the down arrow or **New messages** to follow the reply. Until the page reloads, the phone remembers where you stopped in up to eight recent threads, including across a brief disconnect. Update the VPS and the connector on each computer for continuous history.

In a thread, expand work steps, copy a reply, answer questions or stop the agent. Tap the model name below the message field to search the current agent’s models on that computer. Select a model for the next message. This changes the same thread on the desktop. If another agent is due to take over, the list belongs to that agent. Some agents choose their own model and provide no list.

The same menu shows **Effort** and **Speed** when the model offers them. Tap a level to apply it to this thread on both devices. A lightning bolt marks accelerated replies. They may use up limits sooner or cost extra credits. Choose **Standard** to switch back. Update the connector on each computer to see these options.

To attach a file, tap the plus in the message field, choose one file up to 25 MB and add a message. The percentage shows how much the computer has received. A complete upload is saved under `pasted` in the Kit state folder. If the connection drops, check the thread before sending again. A retry starts the upload from the beginning. Update the VPS and the connector on each computer to use these features.

Tap **Images** at the top of a thread to see the newest pictures first. Older pictures load as you scroll down the gallery. Tap a thumbnail there or in the chat, swipe to browse and tap **Save** for the original. The computer sends attachments, pictures from steps and local files linked in agent replies. Supported formats are PNG, JPEG, GIF, WebP and AVIF up to 25 MB. Deleted files and disconnected drives are unavailable. Web images stay links.

Double-tap a detail or pinch to zoom. Drag to pan the enlarged picture. Tap the percentage to fit the picture again, then swipe to browse in chat or gallery order. The arrow and zoom buttons also work without gestures. Download the original from the toolbar. Copy and system sharing appear when the browser supports them.

Agent replies show Markdown headings, lists, quotes, links, tables and code. Swipe sideways inside a wide table or code block to see the rest. Copy keeps the original Markdown.

Tap the shield below the message field to change permissions for this thread. The choices depend on the next agent. Full access lets the agent run commands without confirmation.

Context shows how much of the context window is in use. Left shows the smallest percentage remaining across plan limits. Tap the percentages for token counts, individual limits and reset times. Missing context is hidden and a dash indicates an unknown balance.

Tap an action to read its command and output. The work heading shows elapsed time and errors. Tap it to collapse the steps and keep the reply visible. Update the VPS service and the connector on each computer.

## Appearance

**Match desktop** follows the selected computer's palette. The feed uses the first online computer with a palette. Before the first sync the phone uses its own appearance. Custom JSON themes supply their colors. Built-in themes without palette files use Graphite or Paper as a base.

The sliders at the top right let you follow the phone instead or choose Graphite, Paper or Catppuccin Mocha. The choice stays on this device.
