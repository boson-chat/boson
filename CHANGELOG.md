## [0.111.5](https://github.com/boson-chat/boson/compare/v0.111.4...v0.111.5) (2026-12-27)

### Performance

* **members:** virtualise the member list and make churn cheap ([#194](https://github.com/boson-chat/boson/issues/194)) ([60dfce4](https://github.com/boson-chat/boson/commit/60dfce43e4d60b7bbaae0a119b43c5e38eb61e0d))

## [0.111.4](https://github.com/boson-chat/boson/compare/v0.111.3...v0.111.4) (2026-12-27)

### Performance

* **chat:** render only what a new message changed ([#195](https://github.com/boson-chat/boson/issues/195)) ([1615285](https://github.com/boson-chat/boson/commit/16152856ac3af1c30a5585146cb181e4eef0af1c))

## [0.111.3](https://github.com/boson-chat/boson/compare/v0.111.2...v0.111.3) (2026-12-27)

### Performance

* keep audio setup and storage off the UI hot path ([#193](https://github.com/boson-chat/boson/issues/193)) ([c804877](https://github.com/boson-chat/boson/commit/c80487777ea8f49d39b479240bc1b2f52e013dbb)), closes [#members](https://github.com/boson-chat/boson/issues/members)

## [0.111.2](https://github.com/boson-chat/boson/compare/v0.111.1...v0.111.2) (2026-12-27)

### Bug Fixes

* **bouncer:** say when the web gateway refused the bouncer ([#183](https://github.com/boson-chat/boson/issues/183)) ([a74d224](https://github.com/boson-chat/boson/commit/a74d224f453a4c4f64bdbc58c657528aaca7972e))

## [0.111.1](https://github.com/boson-chat/boson/compare/v0.111.0...v0.111.1) (2026-12-26)

### Bug Fixes

* **directory:** wait for evrd's website approval when pulling from a bouncer ([#192](https://github.com/boson-chat/boson/issues/192)) ([9d2ad7f](https://github.com/boson-chat/boson/commit/9d2ad7fe9f51fb4ab12164d306fb9188659e3c21))

## [0.111.0](https://github.com/boson-chat/boson/compare/v0.110.4...v0.111.0) (2026-12-26)

### Features

* **client:** send SSO accounts to their identity provider to reset a password ([#191](https://github.com/boson-chat/boson/issues/191)) ([bffb34a](https://github.com/boson-chat/boson/commit/bffb34a113f5b80c644802f1025d6d3933d21c5a))

## [0.110.4](https://github.com/boson-chat/boson/compare/v0.110.3...v0.110.4) (2026-12-22)

### Bug Fixes

* **client:** the join dialog fetches the channel list itself, with Refresh ([#190](https://github.com/boson-chat/boson/issues/190)) ([58d6c1b](https://github.com/boson-chat/boson/commit/58d6c1baff63ba7e9c1fb62b2a8f0ecf67c0f3d5))

## [0.110.3](https://github.com/boson-chat/boson/compare/v0.110.2...v0.110.3) (2026-12-21)

### Bug Fixes

* **client:** Connect on a second bouncer network opened the first one ([#189](https://github.com/boson-chat/boson/issues/189)) ([b9f6e0c](https://github.com/boson-chat/boson/commit/b9f6e0c0c4e7ba42443f484ef98fea176502c95c))

## [0.110.2](https://github.com/boson-chat/boson/compare/v0.110.1...v0.110.2) (2026-12-06)

### Bug Fixes

* **client:** sign in to a server as the same account after signing in again ([#188](https://github.com/boson-chat/boson/issues/188)) ([93c916a](https://github.com/boson-chat/boson/commit/93c916aed0ef2ad921f9d4055a4d1352c8aeb3c9))

## [0.110.1](https://github.com/boson-chat/boson/compare/v0.110.0...v0.110.1) (2026-12-06)

### Bug Fixes

* **client:** a long press on a server tile opens its sheet on phones ([#187](https://github.com/boson-chat/boson/issues/187)) ([50cef91](https://github.com/boson-chat/boson/commit/50cef91235145110adcbbc30fa21b1bd8241d637))

## [0.110.0](https://github.com/boson-chat/boson/compare/v0.109.0...v0.110.0) (2026-12-06)

### Features

* **engine:** answer CTCP VERSION and SOURCE as Boson ([#186](https://github.com/boson-chat/boson/issues/186)) ([343c462](https://github.com/boson-chat/boson/commit/343c4622f46768ac94e689d6a338ac5899175b27))

## [0.109.0](https://github.com/boson-chat/boson/compare/v0.108.0...v0.109.0) (2026-11-29)

### Features

* **desktop:** FreeBSD build (amd64, arm64) ([#185](https://github.com/boson-chat/boson/issues/185)) ([917f8e6](https://github.com/boson-chat/boson/commit/917f8e6c527b2d865000e7f4abd3ea3ff72fc300)), closes [#cgo](https://github.com/boson-chat/boson/issues/cgo)

## [0.108.0](https://github.com/boson-chat/boson/compare/v0.107.0...v0.108.0) (2026-11-29)

### Features

* **account:** move your account between Boson servers ([#184](https://github.com/boson-chat/boson/issues/184)) ([015c60a](https://github.com/boson-chat/boson/commit/015c60a8e1c65a6769986bd2702ac6b382cc00ee))

## [0.107.0](https://github.com/boson-chat/boson/compare/v0.106.0...v0.107.0) (2026-11-27)

### Features

* **telemetry:** anonymous daily app ping with a Privacy switch ([#182](https://github.com/boson-chat/boson/issues/182)) ([5a7953d](https://github.com/boson-chat/boson/commit/5a7953d58e7a7bde91c36256129b0393322f98fb))

## [0.106.0](https://github.com/boson-chat/boson/compare/v0.105.2...v0.106.0) (2026-11-27)

### Features

* guest-first web entry, network auto-join channels, boson.chat first in the network sign-in ([#180](https://github.com/boson-chat/boson/issues/180)) ([91ecae4](https://github.com/boson-chat/boson/commit/91ecae436be98e3546c63e9d6fd002295c63c5df)), closes [#channel](https://github.com/boson-chat/boson/issues/channel) [auth#40](https://github.com/boson-chat/auth/issues/40)

## [0.105.2](https://github.com/boson-chat/boson/compare/v0.105.1...v0.105.2) (2026-11-27)

### Bug Fixes

* **sso:** an SSO sign-in goes straight in; the identity key is asked for when needed ([#181](https://github.com/boson-chat/boson/issues/181)) ([f915069](https://github.com/boson-chat/boson/commit/f915069d06bcacf423ca97bce63a9864a4765d96))

## [0.105.1](https://github.com/boson-chat/boson/compare/v0.105.0...v0.105.1) (2026-11-27)

### Bug Fixes

* **client:** reopening the app returns to this device's last server and channel ([#178](https://github.com/boson-chat/boson/issues/178)) ([a9fa043](https://github.com/boson-chat/boson/commit/a9fa0432511f3d71bda7a671abe7215a0ba9b48f))

## [0.105.0](https://github.com/boson-chat/boson/compare/v0.104.6...v0.105.0) (2026-11-27)

### Features

* **voice:** show why a voice channel is locked (the server's lock_reason, on click or tap) ([#179](https://github.com/boson-chat/boson/issues/179)) ([8f9422e](https://github.com/boson-chat/boson/commit/8f9422e53425f26e036eda960f57429c600dd692)), closes [boson-chat/quicvoice#22](https://github.com/boson-chat/quicvoice/issues/22)

## [0.104.6](https://github.com/boson-chat/boson/compare/v0.104.5...v0.104.6) (2026-11-27)

### Bug Fixes

* **netauth:** a federated sign-in goes straight in; its data comes from the home account ([#177](https://github.com/boson-chat/boson/issues/177)) ([8f44633](https://github.com/boson-chat/boson/commit/8f44633d0154ce183f6c26cab1b308217c95965d)), closes [#173](https://github.com/boson-chat/boson/issues/173)

## [0.104.5](https://github.com/boson-chat/boson/compare/v0.104.4...v0.104.5) (2026-11-27)

### Bug Fixes

* **client:** a second device never renames a shared bouncer connection ([#176](https://github.com/boson-chat/boson/issues/176)) ([c9c7c55](https://github.com/boson-chat/boson/commit/c9c7c55d7701da99e16e44ae8844ef8eda153fae))

## [0.104.4](https://github.com/boson-chat/boson/compare/v0.104.3...v0.104.4) (2026-11-27)

### Bug Fixes

* **chat:** no guessed replies; Boson's text replies always quote ([#175](https://github.com/boson-chat/boson/issues/175)) ([c0b77f7](https://github.com/boson-chat/boson/commit/c0b77f7e44688aca5c66d06ad6c308b772b98fa2))

## [0.104.3](https://github.com/boson-chat/boson/compare/v0.104.2...v0.104.3) (2026-11-27)

### Bug Fixes

* **ios:** App Attest entitlement is a string, not the profile's printed array ([#174](https://github.com/boson-chat/boson/issues/174)) ([3841b36](https://github.com/boson-chat/boson/commit/3841b3621dfbf21cf6c820be7a8ad1999dc53827))

## [0.104.2](https://github.com/boson-chat/boson/compare/v0.104.1...v0.104.2) (2026-11-27)

### Bug Fixes

* **netauth:** signed in to the home network is signed in, not a guest ([#173](https://github.com/boson-chat/boson/issues/173)) ([ac9ef19](https://github.com/boson-chat/boson/commit/ac9ef19d77824e0a3c2cc08c8947cc98450f867c))

## [0.104.1](https://github.com/boson-chat/boson/compare/v0.104.0...v0.104.1) (2026-11-27)

### Bug Fixes

* **login:** the sign-in screen wears the network's theme and follows its registration ([#172](https://github.com/boson-chat/boson/issues/172)) ([c78f4a3](https://github.com/boson-chat/boson/commit/c78f4a3658d81ef4dae5982fc9c4e9a9c057c2a9))

## [0.104.0](https://github.com/boson-chat/boson/compare/v0.103.0...v0.104.0) (2026-11-27)

### Features

* **push:** phone push on iOS and Android (relay mailboxes, NSE, FCM) ([#171](https://github.com/boson-chat/boson/issues/171)) ([82f1126](https://github.com/boson-chat/boson/commit/82f112643c2a263f5e68c8530baae34c0cf3bcac)), closes [boson-chat/pushrelay#1](https://github.com/boson-chat/pushrelay/issues/1)

## [0.103.0](https://github.com/boson-chat/boson/compare/v0.102.2...v0.103.0) (2026-11-27)

### Features

* **push:** browser push notifications per server (web client) ([#170](https://github.com/boson-chat/boson/issues/170)) ([93cc689](https://github.com/boson-chat/boson/commit/93cc6892c6b0eafd41a59bf9bb6845089c7b723d))

## [0.102.2](https://github.com/boson-chat/boson/compare/v0.102.1...v0.102.2) (2026-11-27)

### Bug Fixes

* **client:** remember the nick picked per server, and keep a bouncer's ([#169](https://github.com/boson-chat/boson/issues/169)) ([e739676](https://github.com/boson-chat/boson/commit/e7396763203b4a28fae83060097d8a48baf547d1))

## [0.102.1](https://github.com/boson-chat/boson/compare/v0.102.0...v0.102.1) (2026-11-27)

### Bug Fixes

* **web:** a self-hosted web client presents its own network, not boson.chat ([#168](https://github.com/boson-chat/boson/issues/168)) ([c2aada7](https://github.com/boson-chat/boson/commit/c2aada7ee8b246aceb2316346c48034c7dcef770))

## [0.102.0](https://github.com/boson-chat/boson/compare/v0.101.3...v0.102.0) (2026-11-26)

### Features

* **netauth:** federated sign-in ("Continue as alice@home") ([#167](https://github.com/boson-chat/boson/issues/167)) ([05926bb](https://github.com/boson-chat/boson/commit/05926bbeeb4546a9742912813388f7070ddc1df8))

## [0.101.3](https://github.com/boson-chat/boson/compare/v0.101.2...v0.101.3) (2026-11-26)

### Bug Fixes

* **client:** don't reopen the join dialog after MY / Calls ([#166](https://github.com/boson-chat/boson/issues/166)) ([5a72f71](https://github.com/boson-chat/boson/commit/5a72f7162630823687f9f9e49d2023d4ce4586f7))

## [0.101.2](https://github.com/boson-chat/boson/compare/v0.101.1...v0.101.2) (2026-11-26)

### Bug Fixes

* thread sheet on phones; image previews never widen the chat ([#165](https://github.com/boson-chat/boson/issues/165)) ([becd505](https://github.com/boson-chat/boson/commit/becd505144799240c82641efec1216c60db65b1e))

## [0.101.1](https://github.com/boson-chat/boson/compare/v0.101.0...v0.101.1) (2026-11-26)

### Bug Fixes

* **chat:** late lines older than what's in memory stay in time order ([#163](https://github.com/boson-chat/boson/issues/163)) ([6a072ac](https://github.com/boson-chat/boson/commit/6a072acb1da18b65d0c36e52fe3a7d8c25b6fa86))

## [0.101.0](https://github.com/boson-chat/boson/compare/v0.100.0...v0.101.0) (2026-11-26)

### Features

* **chat:** threads from reply chains, with a thread panel ([#164](https://github.com/boson-chat/boson/issues/164)) ([f6487c2](https://github.com/boson-chat/boson/commit/f6487c279b201999bd709a0bb5ab7eb25d68d39f))

## [0.100.0](https://github.com/boson-chat/boson/compare/v0.99.0...v0.100.0) (2026-11-26)

### Features

* **chat:** emoji reactions and deleting your own messages ([#160](https://github.com/boson-chat/boson/issues/160)) ([a144928](https://github.com/boson-chat/boson/commit/a144928595ef9d053d0c82dd5ebecb534b46e73a))

## [0.99.0](https://github.com/boson-chat/boson/compare/v0.98.1...v0.99.0) (2026-11-26)

### Features

* **chat:** replies classic clients can read, text replies read back, replies as mentions, reply context ([#162](https://github.com/boson-chat/boson/issues/162)) ([e2fd68a](https://github.com/boson-chat/boson/commit/e2fd68aeb694c0b887819f8d1591edaec6ba3fe8))

## [0.98.1](https://github.com/boson-chat/boson/compare/v0.98.0...v0.98.1) (2026-11-26)

### Bug Fixes

* **chat:** request event-playback and drop HistServ replay lines ([#161](https://github.com/boson-chat/boson/issues/161)) ([0c5171e](https://github.com/boson-chat/boson/commit/0c5171ebb4be4fb148c43171dd9fbe052e0a7cd1))

## [0.98.0](https://github.com/boson-chat/boson/compare/v0.97.2...v0.98.0) (2026-11-25)

### Features

* notifications per server and channel, synced preferences, mark as read ([#159](https://github.com/boson-chat/boson/issues/159)) ([460d0cf](https://github.com/boson-chat/boson/commit/460d0cf3fdd1c2def513953cef9fb9430e376ed9))

## [0.97.2](https://github.com/boson-chat/boson/compare/v0.97.1...v0.97.2) (2026-11-25)

### Bug Fixes

* **chat:** no skip scrolling back through tall messages ([#158](https://github.com/boson-chat/boson/issues/158)) ([2089a03](https://github.com/boson-chat/boson/commit/2089a03dc5251f3a4ecc6a2f15173b1dbeb5a1f7))

## [0.97.1](https://github.com/boson-chat/boson/compare/v0.97.0...v0.97.1) (2026-11-25)

### Bug Fixes

* **chat:** loading older messages no longer moves the chat ([#157](https://github.com/boson-chat/boson/issues/157)) ([0609f1d](https://github.com/boson-chat/boson/commit/0609f1d9e11e49762d5d8a821eee89c5ba60967d))

## [0.97.0](https://github.com/boson-chat/boson/compare/v0.96.1...v0.97.0) (2026-11-25)

### Features

* **settings:** Server settings grouped like User settings; phones drill down ([#156](https://github.com/boson-chat/boson/issues/156)) ([0ac2d03](https://github.com/boson-chat/boson/commit/0ac2d03ce9437d990bd4fd59fddd588947600143))

## [0.96.1](https://github.com/boson-chat/boson/compare/v0.96.0...v0.96.1) (2026-11-25)

### Bug Fixes

* **chat:** stable scrolling: image boxes reserved before load, no skipping, composer never covers the newest line ([#155](https://github.com/boson-chat/boson/issues/155)) ([3dee2b6](https://github.com/boson-chat/boson/commit/3dee2b6631242164131a7a02a6ebb6665e0e913a))

## [0.96.0](https://github.com/boson-chat/boson/compare/v0.95.7...v0.96.0) (2026-11-25)

### Features

* **settings:** group User settings; phones drill down ([#154](https://github.com/boson-chat/boson/issues/154)) ([7889aea](https://github.com/boson-chat/boson/commit/7889aea349a6652ae29ea1e840eb58c7ea2944e9))

## [0.95.7](https://github.com/boson-chat/boson/compare/v0.95.6...v0.95.7) (2026-11-25)

### Bug Fixes

* **settings:** clean narrow layout for User and Server settings ([#153](https://github.com/boson-chat/boson/issues/153)) ([19958da](https://github.com/boson-chat/boson/commit/19958da38826b886103b04e54113201f886d3d46))

## [0.95.6](https://github.com/boson-chat/boson/compare/v0.95.5...v0.95.6) (2026-11-25)

### Bug Fixes

* **chat:** no member list for DMs, so no endless "Loading members…" ([#152](https://github.com/boson-chat/boson/issues/152)) ([2352c35](https://github.com/boson-chat/boson/commit/2352c359e3c7f278659331f4782b9ed3dc024380))

## [0.95.5](https://github.com/boson-chat/boson/compare/v0.95.4...v0.95.5) (2026-11-25)

### Bug Fixes

* **chat:** no conversations for services, servers and bots unless you write to them ([#150](https://github.com/boson-chat/boson/issues/150)) ([973a745](https://github.com/boson-chat/boson/commit/973a745a32d9e116e60c573d7cc995129d2ea99d))

## [0.95.4](https://github.com/boson-chat/boson/compare/v0.95.3...v0.95.4) (2026-11-25)

### Bug Fixes

* **channels:** a channel that joins late keeps its place in the list ([#149](https://github.com/boson-chat/boson/issues/149)) ([ef857fd](https://github.com/boson-chat/boson/commit/ef857fd4207a3488f395f8c29cc75490f5d3fe74))

## [0.95.3](https://github.com/boson-chat/boson/compare/v0.95.2...v0.95.3) (2026-11-25)

### Bug Fixes

* **bouncer:** a channel parted on another client stays parted ([#151](https://github.com/boson-chat/boson/issues/151)) ([9d928d0](https://github.com/boson-chat/boson/commit/9d928d0dec27b7630ca0660cb46b045b3fb49129))

## [0.95.2](https://github.com/boson-chat/boson/compare/v0.95.1...v0.95.2) (2026-11-25)

### Bug Fixes

* **my:** direct messages newest first, people only ([#148](https://github.com/boson-chat/boson/issues/148)) ([74a938f](https://github.com/boson-chat/boson/commit/74a938f1a8be9b2f5ab5c3ebfa2859cbb48e1ba2))

## [0.95.1](https://github.com/boson-chat/boson/compare/v0.95.0...v0.95.1) (2026-11-24)

### Bug Fixes

* **phone:** channel list opens on the channel you're in ([#147](https://github.com/boson-chat/boson/issues/147)) ([89c4548](https://github.com/boson-chat/boson/commit/89c454819247d9d9ab2246d913669389b77e88ac))

## [0.95.0](https://github.com/boson-chat/boson/compare/v0.94.1...v0.95.0) (2026-11-24)

### Features

* **chat:** read markers, so unread survives closing the app and syncs across clients ([#146](https://github.com/boson-chat/boson/issues/146)) ([c32f761](https://github.com/boson-chat/boson/commit/c32f761ac1f21417ceee1c6914437363d1ad26d4))

## [0.94.1](https://github.com/boson-chat/boson/compare/v0.94.0...v0.94.1) (2026-11-24)

### Bug Fixes

* the app never scrolls as a page on phones, only its panes do ([#145](https://github.com/boson-chat/boson/issues/145)) ([a3c8318](https://github.com/boson-chat/boson/commit/a3c83185c3cc5cd68649f12ab55611a99cb20fdf)), closes [#app](https://github.com/boson-chat/boson/issues/app) [#app](https://github.com/boson-chat/boson/issues/app)

## [0.94.0](https://github.com/boson-chat/boson/compare/v0.93.0...v0.94.0) (2026-11-24)

### Features

* phones drop the top bar; the bell joins the server rail ([#143](https://github.com/boson-chat/boson/issues/143)) ([d40d003](https://github.com/boson-chat/boson/commit/d40d003a63517ad9357e647d92ecdb12366d5597))

## [0.93.0](https://github.com/boson-chat/boson/compare/v0.92.1...v0.93.0) (2026-11-24)

### Features

* full-page conversation search with server history paging ([#142](https://github.com/boson-chat/boson/issues/142)) ([ccb2a5f](https://github.com/boson-chat/boson/commit/ccb2a5f765faca9009b95c1666e66d2d5f1be1cf))

## [0.92.1](https://github.com/boson-chat/boson/compare/v0.92.0...v0.92.1) (2026-11-24)

### Bug Fixes

* **phone:** channel header with search + ⋮ menu, Send inside the composer, no iOS keyboard accessory bar ([#141](https://github.com/boson-chat/boson/issues/141)) ([1de40f5](https://github.com/boson-chat/boson/commit/1de40f50b86fb370c956c5c19d31b64e38eea29c))

## [0.92.0](https://github.com/boson-chat/boson/compare/v0.91.0...v0.92.0) (2026-11-24)

### Features

* UX review fixes — mobile layout, onboarding, confirms, directory, chat replies and search ([#139](https://github.com/boson-chat/boson/issues/139)) ([a3046cb](https://github.com/boson-chat/boson/commit/a3046cb5db0507e823c52ba94baed7cfd94f792a)), closes [#name](https://github.com/boson-chat/boson/issues/name) [#135](https://github.com/boson-chat/boson/issues/135) [#138](https://github.com/boson-chat/boson/issues/138) [#137](https://github.com/boson-chat/boson/issues/137) [auth#26](https://github.com/boson-chat/auth/issues/26) [backend#8](https://github.com/boson-chat/backend/issues/8) [#140](https://github.com/boson-chat/boson/issues/140)

## [0.91.0](https://github.com/boson-chat/boson/compare/v0.90.2...v0.91.0) (2026-11-23)

### Features

* design-system Select replaces every native <select> ([#134](https://github.com/boson-chat/boson/issues/134)) ([4d1a4cf](https://github.com/boson-chat/boson/commit/4d1a4cfe2db08b0c29d8ac496f36d8a2e072fdc1))

## [0.90.2](https://github.com/boson-chat/boson/compare/v0.90.1...v0.90.2) (2026-11-22)

### Bug Fixes

* leaving guest mode is a full sign-out ([#133](https://github.com/boson-chat/boson/issues/133)) ([1612cfa](https://github.com/boson-chat/boson/commit/1612cfa551d3ea38deb55de79e483dc2b95d1931))

## [0.90.1](https://github.com/boson-chat/boson/compare/v0.90.0...v0.90.1) (2026-11-21)

### Bug Fixes

* sign-out clears everything of the account on this device ([#132](https://github.com/boson-chat/boson/issues/132)) ([ca2f112](https://github.com/boson-chat/boson/commit/ca2f11260c987752ec58a9abee64a5898606de3a))

## [0.90.0](https://github.com/boson-chat/boson/compare/v0.89.0...v0.90.0) (2026-11-21)

### Features

* network channels in the client (Joins [#lobby](https://github.com/boson-chat/boson/issues/lobby), first-connect auto-join, admins-only creation) ([#131](https://github.com/boson-chat/boson/issues/131)) ([bdd93f7](https://github.com/boson-chat/boson/commit/bdd93f7cf532c81fbcc368a70f08d2b0987dae46)), closes [#x](https://github.com/boson-chat/boson/issues/x)

## [0.89.0](https://github.com/boson-chat/boson/compare/v0.88.2...v0.89.0) (2026-11-21)

### Features

* link previews, Spotify cards and the YouTube wrapper on the web client ([#130](https://github.com/boson-chat/boson/issues/130)) ([0e24e28](https://github.com/boson-chat/boson/commit/0e24e28771b5f18712afb9dc9abd95a9d5570715))

## [0.88.2](https://github.com/boson-chat/boson/compare/v0.88.1...v0.88.2) (2026-11-21)

### Bug Fixes

* web calls say why the camera or mic isn't going out, and send where they silently didn't ([#129](https://github.com/boson-chat/boson/issues/129)) ([adc48d2](https://github.com/boson-chat/boson/commit/adc48d27e78ddd15f6b126328a77e2ca2677ecab))

## [0.88.1](https://github.com/boson-chat/boson/compare/v0.88.0...v0.88.1) (2026-11-21)

### Bug Fixes

* login password hint says what it unlocks, without the keychain ([#128](https://github.com/boson-chat/boson/issues/128)) ([f2370ed](https://github.com/boson-chat/boson/commit/f2370edd9e24cd59d441d4f7a66017877916cf56))

## [0.88.0](https://github.com/boson-chat/boson/compare/v0.87.3...v0.88.0) (2026-11-21)

### Features

* Boson web client (wasm engine, IRC gateway, web bridges, WebTransport calls, web e2e) ([#127](https://github.com/boson-chat/boson/issues/127)) ([1387a7a](https://github.com/boson-chat/boson/commit/1387a7abe24deed5de6648a82a99fae988ec74f8))

## [0.87.3](https://github.com/boson-chat/boson/compare/v0.87.2...v0.87.3) (2026-11-21)

### Bug Fixes

* themes can't change shape, and cards lose the thick left bar ([#126](https://github.com/boson-chat/boson/issues/126)) ([442ccc2](https://github.com/boson-chat/boson/commit/442ccc206dd1fdecdd56f7a9734ca287c7be6d79))

## [0.87.2](https://github.com/boson-chat/boson/compare/v0.87.1...v0.87.2) (2026-11-21)

### Bug Fixes

* you can register a channel when the network never said you're logged in ([#125](https://github.com/boson-chat/boson/issues/125)) ([5486b7b](https://github.com/boson-chat/boson/commit/5486b7b07ec9a5d1baef84808cf2cadccb3dd8af)), closes [#123](https://github.com/boson-chat/boson/issues/123)

## [0.87.1](https://github.com/boson-chat/boson/compare/v0.87.0...v0.87.1) (2026-11-21)

### Bug Fixes

* phones: the sidebar's "+" buttons line up, and the conversation stays on top while swiping ([#124](https://github.com/boson-chat/boson/issues/124)) ([99d6b92](https://github.com/boson-chat/boson/commit/99d6b9257e6d4fa358628dbf336d28d077a88c3f))

## [0.87.0](https://github.com/boson-chat/boson/compare/v0.86.1...v0.87.0) (2026-11-21)

### Features

* the incoming-call banner is one row (option D), and the full-screen call's buttons are square ([#123](https://github.com/boson-chat/boson/issues/123)) ([861998a](https://github.com/boson-chat/boson/commit/861998a5a1c6465cd8e691e22829f9ef4e40585b))

## [0.86.1](https://github.com/boson-chat/boson/compare/v0.86.0...v0.86.1) (2026-11-21)

### Refactors

* every screen on the shared design system ([#122](https://github.com/boson-chat/boson/issues/122)) ([2e7b793](https://github.com/boson-chat/boson/commit/2e7b7934b3e886383ddc33d2fbbcc0c2bafa3563))

## [0.86.0](https://github.com/boson-chat/boson/compare/v0.85.0...v0.86.0) (2026-11-21)

### Features

* design system foundation: DESIGN.md and one shared component per kind of thing ([#116](https://github.com/boson-chat/boson/issues/116)) ([e2f6847](https://github.com/boson-chat/boson/commit/e2f6847dc263ed1a947b213459b34b17e9495214))

## [0.85.0](https://github.com/boson-chat/boson/compare/v0.84.0...v0.85.0) (2026-11-20)

### Features

* notifications: toasts, the bell, settings, and incoming calls as a banner or full screen ([#115](https://github.com/boson-chat/boson/issues/115)) ([0943e04](https://github.com/boson-chat/boson/commit/0943e0461114d3573e40dbb074dee534b128fe8d))

## [0.84.0](https://github.com/boson-chat/boson/compare/v0.83.0...v0.84.0) (2026-11-20)

### Features

* the phone layout matches the desktop's, without the bottom bar ([#114](https://github.com/boson-chat/boson/issues/114)) ([c3e6ac1](https://github.com/boson-chat/boson/commit/c3e6ac142e270cfc2c1c7faddaf204945f8bb824))

## [0.83.0](https://github.com/boson-chat/boson/compare/v0.82.1...v0.83.0) (2026-11-20)

### Features

* MY is your avatar, with Friends and Calls above your direct messages ([#113](https://github.com/boson-chat/boson/issues/113)) ([0aa16f3](https://github.com/boson-chat/boson/commit/0aa16f3900bc23ce4aa914d9878f6f43c35eb8b5))

## [0.82.1](https://github.com/boson-chat/boson/compare/v0.82.0...v0.82.1) (2026-11-20)

### Bug Fixes

* no join screen for a private call, and the join bar wraps instead of squashing ([#112](https://github.com/boson-chat/boson/issues/112)) ([65ce8f7](https://github.com/boson-chat/boson/commit/65ce8f75f068d0b23de173dd0b124b469ddfb003))

## [0.82.0](https://github.com/boson-chat/boson/compare/v0.81.1...v0.82.0) (2026-11-20)

### Features

* friends and private 1:1 calls ([#111](https://github.com/boson-chat/boson/issues/111)) ([762ab51](https://github.com/boson-chat/boson/commit/762ab513f31d22126ca576f4a6222955135d5342))

## [0.81.1](https://github.com/boson-chat/boson/compare/v0.81.0...v0.81.1) (2026-11-20)

### Bug Fixes

* **client:** list soju/evrd bouncer networks with BOUNCER LISTNETWORKS ([#109](https://github.com/boson-chat/boson/issues/109)) ([bf7feb5](https://github.com/boson-chat/boson/commit/bf7feb5c7b331b5db595073c646806eb818c498f))

## [0.81.0](https://github.com/boson-chat/boson/compare/v0.80.0...v0.81.0) (2026-11-20)

### Features

* voice quality, camera quality and data saver settings ([#108](https://github.com/boson-chat/boson/issues/108)) ([22e448a](https://github.com/boson-chat/boson/commit/22e448a386c151662a2d37806da12f5cc5d1c708))

## [0.80.0](https://github.com/boson-chat/boson/compare/v0.79.0...v0.80.0) (2026-11-20)

### Features

* keep the phone's screen on during a voice call ([#107](https://github.com/boson-chat/boson/issues/107)) ([c4af252](https://github.com/boson-chat/boson/commit/c4af2525b6207c249ab6c1a1568f9e72ccc814da))

## [0.79.0](https://github.com/boson-chat/boson/compare/v0.78.4...v0.79.0) (2026-11-20)

### Features

* guest voice and video for IRC guests ([#106](https://github.com/boson-chat/boson/issues/106)) ([7a6cc65](https://github.com/boson-chat/boson/commit/7a6cc658fcb082f221e72d408f7f7394aedf730e))

## [0.78.4](https://github.com/boson-chat/boson/compare/v0.78.3...v0.78.4) (2026-11-20)

### Bug Fixes

* a video tile with no picture says why ([#105](https://github.com/boson-chat/boson/issues/105)) ([f79ce24](https://github.com/boson-chat/boson/commit/f79ce24cea81a5ddb8c52e0362ac2ebef8ac637f))

## [0.78.3](https://github.com/boson-chat/boson/compare/v0.78.2...v0.78.3) (2026-11-20)

### Bug Fixes

* keep mobile IRC connections alive on cellular instead of dropping them ([#104](https://github.com/boson-chat/boson/issues/104)) ([68ac65f](https://github.com/boson-chat/boson/commit/68ac65f590241245653083a89fd206a3e0150824))

## [0.78.2](https://github.com/boson-chat/boson/compare/v0.78.1...v0.78.2) (2026-11-17)

### Bug Fixes

* a 1:1 call on a phone fills the stage with the other person ([#103](https://github.com/boson-chat/boson/issues/103)) ([a3ffdeb](https://github.com/boson-chat/boson/commit/a3ffdebf472ad1e9eb2e75eb743ebccf26bd8fb6))

## [0.78.1](https://github.com/boson-chat/boson/compare/v0.78.0...v0.78.1) (2026-11-17)

### Bug Fixes

* Android calls show video, and the call screen fills the phone ([#102](https://github.com/boson-chat/boson/issues/102)) ([d6a3ecf](https://github.com/boson-chat/boson/commit/d6a3ecfd0e60b3c66694051ff94f0dbd54c925d7))

## [0.78.0](https://github.com/boson-chat/boson/compare/v0.77.0...v0.78.0) (2026-11-17)

### Features

* live screen picker thumbnails on Windows ([#100](https://github.com/boson-chat/boson/issues/100)) ([0e8c544](https://github.com/boson-chat/boson/commit/0e8c544166d1272f4de5aba25c51d18a41ab0cbb))

## [0.77.0](https://github.com/boson-chat/boson/compare/v0.76.0...v0.77.0) (2026-11-17)

### Features

* "Share sound" with a screen share (macOS 13+), heard in sync by everyone watching ([#99](https://github.com/boson-chat/boson/issues/99)) ([f00c166](https://github.com/boson-chat/boson/commit/f00c166cb50e22de34ba40966a2af66b2418f261))

## [0.76.0](https://github.com/boson-chat/boson/compare/v0.75.0...v0.76.0) (2026-11-17)

### Features

* "Smoother screen shares" (experimental, off by default): screen pacing behind a flag ([#98](https://github.com/boson-chat/boson/issues/98)) ([337f56f](https://github.com/boson-chat/boson/commit/337f56f22c96ace285b6917631b9e61af4a1c826))

## [0.75.0](https://github.com/boson-chat/boson/compare/v0.74.0...v0.75.0) (2026-11-17)

### Features

* screen shares take their 30 fps layer, whatever the tile's size ([#97](https://github.com/boson-chat/boson/issues/97)) ([1fd1458](https://github.com/boson-chat/boson/commit/1fd14582b7d9ef143b5efd88242cd0decacda6f4)), closes [#86](https://github.com/boson-chat/boson/issues/86) [#87](https://github.com/boson-chat/boson/issues/87)

## [0.74.0](https://github.com/boson-chat/boson/compare/v0.73.0...v0.74.0) (2026-11-17)

### Features

* call UI (e): the screen share picker and the "You're sharing" bar ([#96](https://github.com/boson-chat/boson/issues/96)) ([725717f](https://github.com/boson-chat/boson/commit/725717f7a6f72507d856a1c882818ca33ede4562))

## [0.73.0](https://github.com/boson-chat/boson/compare/v0.72.0...v0.73.0) (2026-11-17)

### Features

* call UI (d): the phone call screen, dock, More sheet and minimized bar ([#95](https://github.com/boson-chat/boson/issues/95)) ([7f6b02d](https://github.com/boson-chat/boson/commit/7f6b02db4f51bc88118fc7e9031eda07fccb2625))

## [0.72.0](https://github.com/boson-chat/boson/compare/v0.71.0...v0.72.0) (2026-11-17)

### Features

* call UI (c): the desktop call stage, IN CALL / CHAT panel, in-call strip and pill ([#94](https://github.com/boson-chat/boson/issues/94)) ([4389523](https://github.com/boson-chat/boson/commit/43895237fb754e9069dca3f87815718be8a3f030))

## [0.71.0](https://github.com/boson-chat/boson/compare/v0.70.0...v0.71.0) (2026-11-17)

### Features

* call UI (b): a pre-join view and join sheet; no more one-click joins ([#93](https://github.com/boson-chat/boson/issues/93)) ([1b394c3](https://github.com/boson-chat/boson/commit/1b394c3953d4b11bbec8671d42b6b96e90a150c9))

## [0.70.0](https://github.com/boson-chat/boson/compare/v0.69.12...v0.70.0) (2026-11-17)

### Features

* call UI (a): voice channel face stack, peek list and the voice panel ([#91](https://github.com/boson-chat/boson/issues/91)) ([159b1e8](https://github.com/boson-chat/boson/commit/159b1e8dbdcda08165751da0700a7a71137f1b54))

## [0.69.12](https://github.com/boson-chat/boson/compare/v0.69.11...v0.69.12) (2026-11-17)

### Bug Fixes

* **ci:** run the e2e job on ubuntu-24.04 ([#92](https://github.com/boson-chat/boson/issues/92)) ([b0f5a38](https://github.com/boson-chat/boson/commit/b0f5a38473013f99780eaeb65ca19782a543df5b))

## [0.69.11](https://github.com/boson-chat/boson/compare/v0.69.10...v0.69.11) (2026-11-16)

### Bug Fixes

* the phone call bar's title fits beside its controls ([#89](https://github.com/boson-chat/boson/issues/89)) ([1766c95](https://github.com/boson-chat/boson/commit/1766c9509b9ace4ac4c86d9f63e6721e6cb6db50))

## [0.69.10](https://github.com/boson-chat/boson/compare/v0.69.9...v0.69.10) (2026-11-16)

### Bug Fixes

* a video error can't freeze every tile, and the page's errors reach the app log ([#88](https://github.com/boson-chat/boson/issues/88)) ([33a1f7e](https://github.com/boson-chat/boson/commit/33a1f7e06d99c646b9b2e990b0ee9b8d03590bd1)), closes [#86](https://github.com/boson-chat/boson/issues/86) [#87](https://github.com/boson-chat/boson/issues/87)

## [0.69.9](https://github.com/boson-chat/boson/compare/v0.69.8...v0.69.9) (2026-11-16)

### Bug Fixes

* revert the screen-share pacing ([#86](https://github.com/boson-chat/boson/issues/86)): it left the iPhone's video tiles blank ([#87](https://github.com/boson-chat/boson/issues/87)) ([3f534a3](https://github.com/boson-chat/boson/commit/3f534a3b1ec4783de4be90f9905bf53055d8425d))

## [0.69.8](https://github.com/boson-chat/boson/compare/v0.69.7...v0.69.8) (2026-11-16)

### Bug Fixes

* screen shares play smoothly (30 fps, their own pacing, out of lip sync) ([#86](https://github.com/boson-chat/boson/issues/86)) ([da2a6a9](https://github.com/boson-chat/boson/commit/da2a6a9d66aeb7ae8fd260811a8a630250e8b862))

## [0.69.7](https://github.com/boson-chat/boson/compare/v0.69.6...v0.69.7) (2026-11-16)

### Bug Fixes

* only the front camera's self-view is mirrored; sent video never is ([#85](https://github.com/boson-chat/boson/issues/85)) ([6ae5c34](https://github.com/boson-chat/boson/commit/6ae5c34933c32676aaa81287b4230ff85335b918))

## [0.69.6](https://github.com/boson-chat/boson/compare/v0.69.5...v0.69.6) (2026-11-16)

### Bug Fixes

* **updater:** don't offer a release until its build is attached ([#82](https://github.com/boson-chat/boson/issues/82)) ([b7beb42](https://github.com/boson-chat/boson/commit/b7beb42fa194e7f86a1ac027e9b851953934cf64))

## [0.69.5](https://github.com/boson-chat/boson/compare/v0.69.4...v0.69.5) (2026-11-16)

### Bug Fixes

* the call view fits a phone (picture-in-picture, cards, one bar) ([#84](https://github.com/boson-chat/boson/issues/84)) ([20af6f9](https://github.com/boson-chat/boson/commit/20af6f9aaaef9e0fc888b67e32b10dfdf231da0d))

## [0.69.4](https://github.com/boson-chat/boson/compare/v0.69.3...v0.69.4) (2026-11-16)

### Bug Fixes

* **macos:** the camera no longer crashes the app (camera usage string in the packaged Info.plist) ([#79](https://github.com/boson-chat/boson/issues/79)) ([09cdcbc](https://github.com/boson-chat/boson/commit/09cdcbca46f34b5ad66ee46f08c68e9a5d738700))

## [0.69.3](https://github.com/boson-chat/boson/compare/v0.69.2...v0.69.3) (2026-11-16)

### Bug Fixes

* the camera comes back on after the app was in the background ([#83](https://github.com/boson-chat/boson/issues/83)) ([24fe8b4](https://github.com/boson-chat/boson/commit/24fe8b460b5ae2d0fcb165f72117d74f3d8ff606))

## [0.69.2](https://github.com/boson-chat/boson/compare/v0.69.1...v0.69.2) (2026-11-16)

### Bug Fixes

* Android doesn't require a back camera ([#81](https://github.com/boson-chat/boson/issues/81)) ([fe3c8b6](https://github.com/boson-chat/boson/commit/fe3c8b6ad876cd88ca9bc9d278bdf81af62bcac3))

### Documentation

* video on phones, the screen-share plan, and the App Store vs AGPL caveat ([#78](https://github.com/boson-chat/boson/issues/78)) ([11796ca](https://github.com/boson-chat/boson/commit/11796cabd105cb6629cc70bb4cfcd9e7d54f8c59))

## [0.69.1](https://github.com/boson-chat/boson/compare/v0.69.0...v0.69.1) (2026-11-16)

### Bug Fixes

* the voice bar fits a phone's channel drawer ([#80](https://github.com/boson-chat/boson/issues/80)) ([33dec47](https://github.com/boson-chat/boson/commit/33dec47e83e92a14c450b592a07d77313c82e8bd))

## [0.69.0](https://github.com/boson-chat/boson/compare/v0.68.0...v0.69.0) (2026-11-16)

### Features

* Android camera in calls (Camera2 + MediaCodec) ([#77](https://github.com/boson-chat/boson/issues/77)) ([ee9cce3](https://github.com/boson-chat/boson/commit/ee9cce31ca644c6110933bb639cbe5d0955aad44))

## [0.68.0](https://github.com/boson-chat/boson/compare/v0.67.0...v0.68.0) (2026-11-16)

### Features

* iOS camera in calls (native capture on iPhone/iPad) ([#76](https://github.com/boson-chat/boson/issues/76)) ([f61011a](https://github.com/boson-chat/boson/commit/f61011a73285a25b198f0e7a4b32b44ce0207e97))

## [0.67.0](https://github.com/boson-chat/boson/compare/v0.66.0...v0.67.0) (2026-11-16)

### Features

* remember people's hosts after they leave ([#75](https://github.com/boson-chat/boson/issues/75)) ([d67c420](https://github.com/boson-chat/boson/commit/d67c42034afb33d2bd245fbf53e266dab56347cf))

## [0.66.0](https://github.com/boson-chat/boson/compare/v0.65.0...v0.66.0) (2026-11-16)

### Features

* watch a call's video on phones; watch-only builds show no send buttons ([#74](https://github.com/boson-chat/boson/issues/74)) ([5352ba4](https://github.com/boson-chat/boson/commit/5352ba4e28e5e1b3691d2e3fe80f0d6f2e70fc1a))

## [0.65.0](https://github.com/boson-chat/boson/compare/v0.64.0...v0.65.0) (2026-11-16)

### Features

* lip sync holds through silences and delays audio when video is late ([#72](https://github.com/boson-chat/boson/issues/72)) ([bdd46a4](https://github.com/boson-chat/boson/commit/bdd46a4ce7c7e4b8ec54382adb5afd6e83ba6438))

## [0.64.0](https://github.com/boson-chat/boson/compare/v0.63.0...v0.64.0) (2026-11-16)

### Features

* call view for voice channels with video (camera, screen, tiles, lip sync) ([#71](https://github.com/boson-chat/boson/issues/71)) ([95ac97b](https://github.com/boson-chat/boson/commit/95ac97b11b4fae9ce1de5869f97aa19cd5b26488))

## [0.63.0](https://github.com/boson-chat/boson/compare/v0.62.1...v0.63.0) (2026-11-16)

### Features

* video in voice channels (engine): tickets, quicvideod, frames, lip sync ([#70](https://github.com/boson-chat/boson/issues/70)) ([beae9e2](https://github.com/boson-chat/boson/commit/beae9e298fe9822cae525e05d8d319d4e5bd1dc2))

## [0.62.1](https://github.com/boson-chat/boson/compare/v0.62.0...v0.62.1) (2026-11-16)

### Bug Fixes

* phone scrolling, folded events, rejoin with status, fewer "You joined" ([#68](https://github.com/boson-chat/boson/issues/68)) ([999d03e](https://github.com/boson-chat/boson/commit/999d03e6b63ec69453d53da821949c9f31e956a2))

## [0.62.0](https://github.com/boson-chat/boson/compare/v0.61.2...v0.62.0) (2026-11-16)

### Features

* what's new in every release since yours, not just the latest ([#69](https://github.com/boson-chat/boson/issues/69)) ([81991ab](https://github.com/boson-chat/boson/commit/81991ab59cf868fd2af61ea6a8c5283f45910967))

## [0.61.2](https://github.com/boson-chat/boson/compare/v0.61.1...v0.61.2) (2026-11-16)

### Bug Fixes

* load older messages on touch scrolling (iOS/Android) ([#67](https://github.com/boson-chat/boson/issues/67)) ([120c43b](https://github.com/boson-chat/boson/commit/120c43b4921276d190da656fb6bca0eddea52986))

## [0.61.1](https://github.com/boson-chat/boson/compare/v0.61.0...v0.61.1) (2026-11-16)

### Bug Fixes

* give phone messages and the composer room ([#66](https://github.com/boson-chat/boson/issues/66)) ([bbddbd4](https://github.com/boson-chat/boson/commit/bbddbd4ec28a1611b032c42087d199497aeeab29))

## [0.61.0](https://github.com/boson-chat/boson/compare/v0.60.0...v0.61.0) (2026-11-15)

### Features

* mobile composer, keyboard and density fixes ([#65](https://github.com/boson-chat/boson/issues/65)) ([c81bb6a](https://github.com/boson-chat/boson/commit/c81bb6a33ed5467c2ccd7b1aa05846bc3e6fb07f))

## [0.60.0](https://github.com/boson-chat/boson/compare/v0.59.0...v0.60.0) (2026-11-15)

### Features

* drag to reorder channels in the sidebar, with saved positions ([#64](https://github.com/boson-chat/boson/issues/64)) ([e7bbee6](https://github.com/boson-chat/boson/commit/e7bbee6422b78831d226599e0fc5fe98c4d66a07))

## [0.59.0](https://github.com/boson-chat/boson/compare/v0.58.1...v0.59.0) (2026-11-15)

### Features

* voice on iOS and Android ([#63](https://github.com/boson-chat/boson/issues/63)) ([c4fc765](https://github.com/boson-chat/boson/commit/c4fc7655bf7be47f4e7aa768c9b9f94326d450f1))

### Documentation

* license under AGPL-3.0-only ([#62](https://github.com/boson-chat/boson/issues/62)) ([f9bb08e](https://github.com/boson-chat/boson/commit/f9bb08effda167acdcaae338a4b2856e1623a9fc))

## [0.58.1](https://github.com/boson-chat/boson/compare/v0.58.0...v0.58.1) (2026-11-15)

### Bug Fixes

* drop elkjs (EPL-2.0) from the bundle ([#61](https://github.com/boson-chat/boson/issues/61)) ([5b62ea4](https://github.com/boson-chat/boson/commit/5b62ea4df4554dbf1a60765829b6a8feb67f40bd))

## [0.58.0](https://github.com/boson-chat/boson/compare/v0.57.3...v0.58.0) (2026-11-15)

### Features

* in-app updates ([#60](https://github.com/boson-chat/boson/issues/60)) ([0da0bfd](https://github.com/boson-chat/boson/commit/0da0bfd1bde011ba7e2e1e25ec4674b7c73c9f1d))

## [0.57.3](https://github.com/boson-chat/boson/compare/v0.57.2...v0.57.3) (2026-11-15)

### Performance

* image cache and virtualized message list (2/2: windowed list, memory windows) ([#59](https://github.com/boson-chat/boson/issues/59)) ([a6497f0](https://github.com/boson-chat/boson/commit/a6497f04143eccc34e13e62a0f43c1d5f6d42dc8))

## [0.57.2](https://github.com/boson-chat/boson/compare/v0.57.1...v0.57.2) (2026-11-15)

### Performance

* image cache and virtualized message list (1/2: on-disk image cache) ([#58](https://github.com/boson-chat/boson/issues/58)) ([72d8a63](https://github.com/boson-chat/boson/commit/72d8a6347203b89572bf09f974b457b246637b41))

## [0.57.1](https://github.com/boson-chat/boson/compare/v0.57.0...v0.57.1) (2026-11-15)

### Bug Fixes

* network sign-in and uploads on iOS ([#57](https://github.com/boson-chat/boson/issues/57)) ([1b4036e](https://github.com/boson-chat/boson/commit/1b4036eccbe12bfbadf2a919c77022954aa4e4e5)), closes [#55](https://github.com/boson-chat/boson/issues/55)

### Documentation

* plan for the web client — the engine as WebAssembly at boson.chat/chat ([#27](https://github.com/boson-chat/boson/issues/27)) ([5563db5](https://github.com/boson-chat/boson/commit/5563db55e3267f46395cec0a3c72dfab3495dc34))

## [0.57.0](https://github.com/boson-chat/boson/compare/v0.56.1...v0.57.0) (2026-11-15)

### Features

* uploads to your boson account's files host, and several files at once ([#56](https://github.com/boson-chat/boson/issues/56)) ([4b8c528](https://github.com/boson-chat/boson/commit/4b8c528a2f476431e9f3eb9925f347091b6cfc05))

## [0.56.1](https://github.com/boson-chat/boson/compare/v0.56.0...v0.56.1) (2026-11-15)

### Bug Fixes

* uploads in the native desktop app ([#55](https://github.com/boson-chat/boson/issues/55)) ([94a4599](https://github.com/boson-chat/boson/commit/94a459967fffad240a67154fcbdab37153893adf))

## [0.56.0](https://github.com/boson-chat/boson/compare/v0.55.2...v0.56.0) (2026-11-15)

### Features

* file and image uploads ([#54](https://github.com/boson-chat/boson/issues/54)) ([cefc330](https://github.com/boson-chat/boson/commit/cefc33071232acbf0d6e7a886e771da9cc86f091))

## [0.55.2](https://github.com/boson-chat/boson/compare/v0.55.1...v0.55.2) (2026-11-15)

### Bug Fixes

* no notifications for the open channel; quiet CTCP, notices and replays ([#53](https://github.com/boson-chat/boson/issues/53)) ([5935a41](https://github.com/boson-chat/boson/commit/5935a41af56c08c34b914581ce9e02529b065385))

## [0.55.1](https://github.com/boson-chat/boson/compare/v0.55.0...v0.55.1) (2026-11-15)

### Build

* move backend and website to their own repos ([#52](https://github.com/boson-chat/boson/issues/52)) ([8b70399](https://github.com/boson-chat/boson/commit/8b703998561d2e5e80a71e767c9b4bef4b33abee))

## [0.55.0](https://github.com/boson-chat/boson/compare/v0.54.0...v0.55.0) (2026-11-15)

### Features

* light + dark variants for network themes in the client ([#51](https://github.com/boson-chat/boson/issues/51)) ([76232d8](https://github.com/boson-chat/boson/commit/76232d828cf9eb1fcfd0b3ce29f1a7278c211449))

## [0.54.0](https://github.com/boson-chat/boson/compare/v0.53.0...v0.54.0) (2026-11-14)

### Features

* nick claims can be turned off (off by default), own inbound mail config ([#50](https://github.com/boson-chat/boson/issues/50)) ([286769e](https://github.com/boson-chat/boson/commit/286769e61c467354cb4cca305cce20c65e85f5e0))

## [0.53.0](https://github.com/boson-chat/boson/compare/v0.52.1...v0.53.0) (2026-11-14)

### Features

* **client:** drag and drop images onto the avatar, server icon/banner and theme pickers ([#49](https://github.com/boson-chat/boson/issues/49)) ([84ae4cc](https://github.com/boson-chat/boson/commit/84ae4cc32f0f2d4b840d90aa43c57b08de711364))

## [0.52.1](https://github.com/boson-chat/boson/compare/v0.52.0...v0.52.1) (2026-11-14)

### Bug Fixes

* **client:** network themes accept null branding_url and theme ([#48](https://github.com/boson-chat/boson/issues/48)) ([7c37ba7](https://github.com/boson-chat/boson/commit/7c37ba726e12d8449097111c3851431ffbefe66e))

## [0.52.0](https://github.com/boson-chat/boson/compare/v0.51.1...v0.52.0) (2026-11-14)

### Features

* **client:** network themes — colors, pane backgrounds, logos, sign-in backgrounds ([#46](https://github.com/boson-chat/boson/issues/46)) ([c84b055](https://github.com/boson-chat/boson/commit/c84b0555d321d6854f16e0c5c44616965217878f))

## [0.51.1](https://github.com/boson-chat/boson/compare/v0.51.0...v0.51.1) (2026-11-14)

### Bug Fixes

* **client:** retry startup loads instead of needing a relaunch ([#45](https://github.com/boson-chat/boson/issues/45)) ([dc48e47](https://github.com/boson-chat/boson/commit/dc48e47667512e14f6392a8889ecde9c3ae39077))

## [0.51.0](https://github.com/boson-chat/boson/compare/v0.50.0...v0.51.0) (2026-11-14)

### Features

* **client:** use another server — sign in to a self-hosted network from the login screen ([#44](https://github.com/boson-chat/boson/issues/44)) ([1ea93df](https://github.com/boson-chat/boson/commit/1ea93dfae2acaddc9de5666f79cc85c13d91f06a))

## [0.50.0](https://github.com/boson-chat/boson/compare/v0.49.1...v0.50.0) (2026-11-14)

### Features

* **client:** sign in to self-hosted networks with their own accounts ([#43](https://github.com/boson-chat/boson/issues/43)) ([396f428](https://github.com/boson-chat/boson/commit/396f42894df9716e17c9c0e7c22fc651fe832335))

## [0.49.1](https://github.com/boson-chat/boson/compare/v0.49.0...v0.49.1) (2026-11-14)

### Bug Fixes

* **client:** server icons, banners and profile image after the directory cutover ([#42](https://github.com/boson-chat/boson/issues/42)) ([5abdc04](https://github.com/boson-chat/boson/commit/5abdc0456aff7c5e9b757c7e4ab66dfdb0864e75)), closes [boson-chat/directory#5](https://github.com/boson-chat/directory/issues/5)

## [0.49.0](https://github.com/boson-chat/boson/compare/v0.48.1...v0.49.0) (2026-11-14)

### Features

* **backend:** drop the legacy server-directory tables ([#41](https://github.com/boson-chat/boson/issues/41)) ([9dad3cb](https://github.com/boson-chat/boson/commit/9dad3cbbba42ac81f060779a5270b3a507ce66c8))

## [0.48.1](https://github.com/boson-chat/boson/compare/v0.48.0...v0.48.1) (2026-11-14)

### Bug Fixes

* **client:** show your listings in the hosting modal again ([#39](https://github.com/boson-chat/boson/issues/39)) ([109845d](https://github.com/boson-chat/boson/commit/109845df26cd6473108ac4ff7b3504069123dbb7)), closes [#38](https://github.com/boson-chat/boson/issues/38)

## [0.48.0](https://github.com/boson-chat/boson/compare/v0.47.0...v0.48.0) (2026-11-14)

### Features

* multi-directory browse + hosting on the /v1 network directory ([#36](https://github.com/boson-chat/boson/issues/36)) ([29454cc](https://github.com/boson-chat/boson/commit/29454ccdd90c99f0829a45b4c58f887c854c251a))

## [0.47.0](https://github.com/boson-chat/boson/compare/v0.46.0...v0.47.0) (2026-11-14)

### Features

* channel registration and ChanServ management across Ergo, Anope and Atheme ([#37](https://github.com/boson-chat/boson/issues/37)) ([254024f](https://github.com/boson-chat/boson/commit/254024f46a6bf61568a7bd307049e11b9eb6f203))

## [0.46.0](https://github.com/boson-chat/boson/compare/v0.45.0...v0.46.0) (2026-11-14)

### Features

* voice channel management and sign in with SSO ([#35](https://github.com/boson-chat/boson/issues/35)) ([46e01e9](https://github.com/boson-chat/boson/commit/46e01e9acdcc04e0c75b6a1d507503f433227b8d))

## [0.45.0](https://github.com/boson-chat/boson/compare/v0.44.1...v0.45.0) (2026-11-14)

### Features

* voice channels in the desktop app ([6de271d](https://github.com/boson-chat/boson/commit/6de271dcf5ce9c791ef471dcbe62954f764c8359))

## [0.44.1](https://github.com/boson-chat/boson/compare/v0.44.0...v0.44.1) (2026-11-14)

### Bug Fixes

* **website:** ship .well-known/boson.json to Cloudflare ([6ca087e](https://github.com/boson-chat/boson/commit/6ca087e58899de31478024f95b1696f88077c493))

## [0.44.0](https://github.com/boson-chat/boson/compare/v0.43.0...v0.44.0) (2026-11-14)

### Features

* **website:** serve /.well-known/boson.json for client discovery ([b394a5d](https://github.com/boson-chat/boson/commit/b394a5d008eacc3b936c708e0e900d2448198f1d))

## [0.43.0](https://github.com/boson-chat/boson/compare/v0.42.0...v0.43.0) (2026-11-13)

### Features

* replace Supabase Auth with the boson auth service ([2f50088](https://github.com/boson-chat/boson/commit/2f50088402a72e892b012e2f6660718817281a04))

## [0.42.0](https://github.com/boson-chat/boson/compare/v0.41.0...v0.42.0) (2026-10-27)

### Features

* **android:** APK in releases, and hover cards that stay on screen ([#30](https://github.com/boson-chat/boson/issues/30)) ([bb014e6](https://github.com/boson-chat/boson/commit/bb014e60d8b471925aec8a97ee4e30d13cc4456d))

## [0.41.0](https://github.com/boson-chat/boson/compare/v0.40.0...v0.41.0) (2026-10-25)

### Features

* user profiles, clickable nicks, in-app links, faster channel loading ([#29](https://github.com/boson-chat/boson/issues/29)) ([3971640](https://github.com/boson-chat/boson/commit/3971640b2af6e45faf2aedd25e0b4ee13a0ec03b))

## [0.40.0](https://github.com/boson-chat/boson/compare/v0.39.1...v0.40.0) (2026-10-25)

### Features

* **mobile:** Boson on iOS (Wails v3) — plan, spike and phone UI ([#28](https://github.com/boson-chat/boson/issues/28)) ([1a8e0a5](https://github.com/boson-chat/boson/commit/1a8e0a5502373ded12b9adf68101cb1188c27fe8)), closes [#app](https://github.com/boson-chat/boson/issues/app)

## [0.39.1](https://github.com/boson-chat/boson/compare/v0.39.0...v0.39.1) (2026-10-16)

### Bug Fixes

* flaky e2e tests — lost NickServ password, early bouncer 'connected', lightbox Escape ([#26](https://github.com/boson-chat/boson/issues/26)) ([687394a](https://github.com/boson-chat/boson/commit/687394ae5dfb64b0f1be147ce9b681c958576250))

## [0.39.0](https://github.com/boson-chat/boson/compare/v0.38.0...v0.39.0) (2026-10-16)

### Features

* **desktop:** separate Apple Silicon and Intel macOS builds ([#25](https://github.com/boson-chat/boson/issues/25)) ([2714e7c](https://github.com/boson-chat/boson/commit/2714e7ce92a2d6a1a8f62baf4457fb386475aa78))

## [0.38.0](https://github.com/boson-chat/boson/compare/v0.37.0...v0.38.0) (2026-10-16)

### Features

* **desktop:** ship the Wails app; remove the Electron client ([#24](https://github.com/boson-chat/boson/issues/24)) ([bf87cf5](https://github.com/boson-chat/boson/commit/bf87cf52b010fcdc6b6e0513e6181ab2394892e6))

## [0.37.0](https://github.com/boson-chat/boson/compare/v0.36.4...v0.37.0) (2026-10-16)

### Features

* **desktop:** migrate to Wails v3 — plan, engine transport, shell, e2e in CI ([#22](https://github.com/boson-chat/boson/issues/22)) ([9fc595a](https://github.com/boson-chat/boson/commit/9fc595a2d0702a266503c2f869ee40c059cc4cc6)), closes [#23](https://github.com/boson-chat/boson/issues/23)

## [0.36.4](https://github.com/boson-chat/boson/compare/v0.36.3...v0.36.4) (2026-10-14)

### Bug Fixes

* **client:** stop bouncer replays duplicating lines after each reconnect ([#19](https://github.com/boson-chat/boson/issues/19)) ([0261729](https://github.com/boson-chat/boson/commit/0261729c93ed53c7ba8ff5fd82a99bd8a4418d41))

## [0.36.3](https://github.com/boson-chat/boson/compare/v0.36.2...v0.36.3) (2026-10-13)

### Bug Fixes

* **client:** keep the server rail in a fixed order; drag tiles to reorder ([#18](https://github.com/boson-chat/boson/issues/18)) ([fda68e5](https://github.com/boson-chat/boson/commit/fda68e5e37c07c563d9882b5d745bb4422ef4888))

## [0.36.2](https://github.com/boson-chat/boson/compare/v0.36.1...v0.36.2) (2026-10-12)

### Bug Fixes

* **client:** ASCII-art banners as cards, pasted markdown as documents, plain topics ([#17](https://github.com/boson-chat/boson/issues/17)) ([180d6bc](https://github.com/boson-chat/boson/commit/180d6bcc39766fd83436b3a5a9f7a0bec077ba1d)), closes [mailto/#anchor](https://github.com/boson-chat/mailto//issues/anchor)

## [0.36.1](https://github.com/boson-chat/boson/compare/v0.36.0...v0.36.1) (2026-10-12)

### Bug Fixes

* **bouncer:** stop showing "isn't connected" while the bouncer is connected ([#16](https://github.com/boson-chat/boson/issues/16)) ([5310853](https://github.com/boson-chat/boson/commit/53108530e528c0103df4003ef779ab340e9d3755))

## [0.36.0](https://github.com/boson-chat/boson/compare/v0.35.1...v0.36.0) (2026-10-12)

### Features

* **client:** colour picker in the theme editor; website docs for themes ([#14](https://github.com/boson-chat/boson/issues/14)) ([e5b16c1](https://github.com/boson-chat/boson/commit/e5b16c1625ac2a74b33ad072cca133c08b24d050)), closes [#rrggbbaa](https://github.com/boson-chat/boson/issues/rrggbbaa)

## [0.35.1](https://github.com/boson-chat/boson/compare/v0.35.0...v0.35.1) (2026-10-12)

### Bug Fixes

* **client:** YouTube embeds that refused to play ("This video is unavailable") ([#15](https://github.com/boson-chat/boson/issues/15)) ([5f3eaa7](https://github.com/boson-chat/boson/commit/5f3eaa7c938593de642e153f80d1baf65aedabc5))

## [0.35.0](https://github.com/boson-chat/boson/compare/v0.34.0...v0.35.0) (2026-10-12)

### Features

* **bouncer:** fetch backlog on every attach, DMs included; keep what was read across a reconnect ([#13](https://github.com/boson-chat/boson/issues/13)) ([0b7c959](https://github.com/boson-chat/boson/commit/0b7c959db402f19050fb09897c0272a006bb0cc1))

## [0.34.0](https://github.com/boson-chat/boson/compare/v0.33.0...v0.34.0) (2026-10-12)

### Features

* **client:** themes, with built-ins, an in-app editor and JSON theme files ([#12](https://github.com/boson-chat/boson/issues/12)) ([8dde436](https://github.com/boson-chat/boson/commit/8dde436ed0125cc51af51ec14a19a75b323eecfc))

## [0.33.0](https://github.com/boson-chat/boson/compare/v0.32.3...v0.33.0) (2026-10-11)

### Features

* **bouncer:** trust or reject a network certificate the bouncer refuses ([#10](https://github.com/boson-chat/boson/issues/10)) ([64b15d9](https://github.com/boson-chat/boson/commit/64b15d90c7ed6e0c33d6a2d20ca67ae29770c4e8))

## [0.32.3](https://github.com/boson-chat/boson/compare/v0.32.2...v0.32.3) (2026-10-11)

### Bug Fixes

* **bouncer:** fast sending, no stuck states, join progress; stays on the network ([#9](https://github.com/boson-chat/boson/issues/9)) ([0e7ac92](https://github.com/boson-chat/boson/commit/0e7ac922c5a9558017e63d2e4c42a463f9985527))

## [0.32.2](https://github.com/boson-chat/boson/compare/v0.32.1...v0.32.2) (2026-10-11)

### Bug Fixes

* **engine:** fast message sending — per-connection priority send queue ([#8](https://github.com/boson-chat/boson/issues/8)) ([3711b58](https://github.com/boson-chat/boson/commit/3711b5808b23a1aecf9827964340548b686d0395))

### Documentation

* **website:** macOS builds are signed + notarized; macOS 13+ ([#7](https://github.com/boson-chat/boson/issues/7)) ([e9c7b17](https://github.com/boson-chat/boson/commit/e9c7b17ac3d9a8a7d0df86faf16a431d1d4d4496))

## [0.32.1](https://github.com/boson-chat/boson/compare/v0.32.0...v0.32.1) (2026-10-10)

### Bug Fixes

* **release:** import the signing cert into our own keychain on CI ([#6](https://github.com/boson-chat/boson/issues/6)) ([0eeb878](https://github.com/boson-chat/boson/commit/0eeb878930d00118b010998341b39ea8131dec2e))

## [0.32.0](https://github.com/boson-chat/boson/compare/v0.31.1...v0.32.0) (2026-10-10)

### Features

* **release:** Developer ID signing + notarization for macOS when secrets exist ([#5](https://github.com/boson-chat/boson/issues/5)) ([a62a7c0](https://github.com/boson-chat/boson/commit/a62a7c0f9d57bb1f54f2a2bb206828ef6cd111fd))

## [0.31.1](https://github.com/boson-chat/boson/compare/v0.31.0...v0.31.1) (2026-10-10)

### Bug Fixes

* **release:** pin electron so electron-builder can package the app ([#4](https://github.com/boson-chat/boson/issues/4)) ([78f13ac](https://github.com/boson-chat/boson/commit/78f13ac42c339bb527f0a79c228aac4d2500978c))

## [0.31.0](https://github.com/boson-chat/boson/compare/v0.30.1...v0.31.0) (2026-10-10)

### Features

* bouncer network control, loaders & app icon, Electron 44, review fixes ([#3](https://github.com/boson-chat/boson/issues/3)) ([0ab1e9e](https://github.com/boson-chat/boson/commit/0ab1e9e4d2027f307dbeea414664e98fd27df4c8))

## [0.30.1](https://github.com/boson-chat/boson/compare/v0.30.0...v0.30.1) (2026-07-05)

### Bug Fixes

* address code-review findings across engine, backend & client ([#2](https://github.com/boson-chat/boson/issues/2)) ([bb0fa5d](https://github.com/boson-chat/boson/commit/bb0fa5d77320d360cb9d773b45ce1bbe598303cb))

## [0.30.0](https://github.com/boson-chat/boson/compare/v0.29.4...v0.30.0) (2026-06-21)

### Features

* **client:** add password, SASL & skip-TLS options to manual server add ([9e4810b](https://github.com/boson-chat/boson/commit/9e4810baaf8fbf74241b6310c6c547bb6c56c5dc))

## [0.29.4](https://github.com/boson-chat/boson/compare/v0.29.3...v0.29.4) (2026-06-18)

### Bug Fixes

* **client:** stick to bottom on live appends via a live scroll tracker ([3750612](https://github.com/boson-chat/boson/commit/37506120c0f743d6174b4dcfd41bdb1d4c64a154))

## [0.29.3](https://github.com/boson-chat/boson/compare/v0.29.2...v0.29.3) (2026-06-15)

### Bug Fixes

* **website:** replace Services feature shot with the NickServ identity panel ([73c066b](https://github.com/boson-chat/boson/commit/73c066b3d3061a457170b354b5e825d9c645291c))

## [0.29.2](https://github.com/boson-chat/boson/compare/v0.29.1...v0.29.2) (2026-06-14)

### Bug Fixes

* **client:** order messages by timestamp (ZNC buffer replay) ([a4bbb5e](https://github.com/boson-chat/boson/commit/a4bbb5e63b5778a35234b85cc886dca61c29f6a7))

### Build

* **client:** ship ARM64 Linux (AppImage + deb) ([130286b](https://github.com/boson-chat/boson/commit/130286bf94b52a9b1b5fba57aed90aa41c0150b1))

### Documentation

* **website:** features page, fresh screenshots, accurate copy ([eb41603](https://github.com/boson-chat/boson/commit/eb4160314931dc6a0ab48c3182f8eb0f94bdde01))

## [0.29.1](https://github.com/boson-chat/boson/compare/v0.29.0...v0.29.1) (2026-06-14)

### Bug Fixes

* **client:** chat input shows the active server's nick, not the global one ([bebaa6e](https://github.com/boson-chat/boson/commit/bebaa6ef5a18d6d3a5733049224aacace2240522))

## [0.29.0](https://github.com/boson-chat/boson/compare/v0.28.0...v0.29.0) (2026-06-14)

### Features

* **client:** resizable panels, server-name notifications, fixes ([92365cc](https://github.com/boson-chat/boson/commit/92365ccf7464c6ee8c629df20dd1e17d0ffbfd75)), closes [#team](https://github.com/boson-chat/boson/issues/team) [#team](https://github.com/boson-chat/boson/issues/team)

## [0.28.0](https://github.com/boson-chat/boson/compare/v0.27.0...v0.28.0) (2026-06-14)

### Features

* **client:** desktop notifications + Lucide icons ([bf63ac9](https://github.com/boson-chat/boson/commit/bf63ac9d4979a1bae342cd561f70d4af2dfc1fa2))

## [0.27.0](https://github.com/boson-chat/boson/compare/v0.26.1...v0.27.0) (2026-06-14)

### Features

* **client:** loopback renderer origin + API proxy for inline embeds ([bcd7ce4](https://github.com/boson-chat/boson/commit/bcd7ce4633bf7da04e39bf3af4d6cc6fc7a4a710))

## [0.26.1](https://github.com/boson-chat/boson/compare/v0.26.0...v0.26.1) (2026-06-14)

### Bug Fixes

* **client:** serve packaged renderer over loopback http for YouTube embeds ([83b67fd](https://github.com/boson-chat/boson/commit/83b67fdc32711dc48768f8bb3256dffea26d4272))

## [0.26.0](https://github.com/boson-chat/boson/compare/v0.25.3...v0.26.0) (2026-06-14)

### Features

* **client:** serve packaged renderer from app:// for inline embeds ([b53beb4](https://github.com/boson-chat/boson/commit/b53beb495b75ebbc3751a13b820a1d514a55cfb2))

## [0.25.3](https://github.com/boson-chat/boson/compare/v0.25.2...v0.25.3) (2026-06-14)

### Bug Fixes

* **client:** avoid YouTube Error 153 on file:// (packaged) builds ([0946aaa](https://github.com/boson-chat/boson/commit/0946aaa935bc575b2e922d3402a33052c5998b4b))

## [0.25.2](https://github.com/boson-chat/boson/compare/v0.25.1...v0.25.2) (2026-06-14)

### Bug Fixes

* **client:** tolerate empty/spacer rows when parsing pasted tables ([708f5c2](https://github.com/boson-chat/boson/commit/708f5c2ce6ccea7f1aa4d950ccaac9194024dc31))

## [0.25.1](https://github.com/boson-chat/boson/compare/v0.25.0...v0.25.1) (2026-06-14)

### Bug Fixes

* **client:** split multiple pasted tables + cap rows with expand ([0717479](https://github.com/boson-chat/boson/commit/0717479c142d3bdeea0eda6e258fe3391a1df5da))

## [0.25.0](https://github.com/boson-chat/boson/compare/v0.24.0...v0.25.0) (2026-06-14)

### Features

* **client:** channel ops, rich embeds, markdown/tables, Spotify ([3033e29](https://github.com/boson-chat/boson/commit/3033e295446c67fe5eac2a6af97e92add2fdbe0f))

## [0.24.0](https://github.com/boson-chat/boson/compare/v0.23.0...v0.24.0) (2026-06-14)

### Features

* bouncer support, IRCv3 scrollback, and signals-based message store ([9372367](https://github.com/boson-chat/boson/commit/9372367b618918a85ab12705501f57e2ab6c1cc5))

## [0.23.0](https://github.com/boson-chat/boson/compare/v0.22.0...v0.23.0) (2026-06-13)

### Features

* **website:** show server icon + banner on the discover page ([20d6289](https://github.com/boson-chat/boson/commit/20d6289c24658ace213435dc203ce66741116875))

## [0.22.0](https://github.com/boson-chat/boson/compare/v0.21.0...v0.22.0) (2026-06-13)

### Features

* account-based operator management + server icon/banner display ([e9cbbfd](https://github.com/boson-chat/boson/commit/e9cbbfde7a9a92d4c4615b0c9d47556e225b25c0))
* **client:** recall previous sent messages with Up/Down in the composer ([5deb63b](https://github.com/boson-chat/boson/commit/5deb63b3448a063757b588f3223b3d41ab1e483b))

## [0.21.0](https://github.com/boson-chat/boson/compare/v0.20.0...v0.21.0) (2026-06-12)

### Features

* **backend:** server icon + banner images for directory listings ([876c00e](https://github.com/boson-chat/boson/commit/876c00e03caa9357c812ad32b63c5593d88a76d4))
* **client:** server icon + banner upload UI + directory icon display ([2b1e7a3](https://github.com/boson-chat/boson/commit/2b1e7a3ef45b04a372588531cd87a2c94fef8385))

## [0.20.0](https://github.com/boson-chat/boson/compare/v0.19.1...v0.20.0) (2026-06-12)

### Features

* **client:** show Boson members' profile images in the Inbox ([d0c5e60](https://github.com/boson-chat/boson/commit/d0c5e60bb1a19b11a552336ccb58dea828290c8a))

## [0.19.1](https://github.com/boson-chat/boson/compare/v0.19.0...v0.19.1) (2026-06-12)

### Bug Fixes

* **client:** refresh own avatar in chat immediately after upload ([4cfcf64](https://github.com/boson-chat/boson/commit/4cfcf642bdc47294af801839e30a81af8da0fd21))

## [0.19.0](https://github.com/boson-chat/boson/compare/v0.18.0...v0.19.0) (2026-06-12)

### Features

* **backend:** member presence registry + hybrid lookup ([47d2b34](https://github.com/boson-chat/boson/commit/47d2b34c01d6e56b884dc6caecec31e4ea3840bb))
* **client:** publish presence + show other Boson members' avatars ([a039988](https://github.com/boson-chat/boson/commit/a0399881207dfa5261febed84ee0406606e0f77e))
* forward IRC host + account for Boson-member presence ([4401333](https://github.com/boson-chat/boson/commit/4401333b18b1df9657e5fa75bde8c44d8450915a))

## [0.18.0](https://github.com/boson-chat/boson/compare/v0.17.0...v0.18.0) (2026-06-12)

### Features

* profile image upload + display via Cloudflare R2 ([48051ff](https://github.com/boson-chat/boson/commit/48051ffc306b1a3b68ad2bceb17f5004fb3819e1))

## [0.17.0](https://github.com/boson-chat/boson/compare/v0.16.0...v0.17.0) (2026-06-12)

### Features

* **client:** branded loading states in member list, memo fetch + app splashes ([1a6d9a0](https://github.com/boson-chat/boson/commit/1a6d9a034faae1ce704dcc8a657e3f63f3e788c9))
* **client:** nick-colored avatars on chat message rows ([14faa87](https://github.com/boson-chat/boson/commit/14faa8741e84df092839d667bbaaaa70b34d711d))

## [0.16.0](https://github.com/boson-chat/boson/compare/v0.15.0...v0.16.0) (2026-06-12)

### Features

* **client:** nick-colored initial avatars in the member list ([7bafaf6](https://github.com/boson-chat/boson/commit/7bafaf697dcdd09580ac1b41d4a664943754eff1))

### Bug Fixes

* **client:** self-heal an empty channel member list ([0e2f015](https://github.com/boson-chat/boson/commit/0e2f0150a219f44b8b31f854b2457c345cb5e4db))

## [0.15.0](https://github.com/boson-chat/boson/compare/v0.14.0...v0.15.0) (2026-06-12)

### Features

* **client:** split Inbox into Messages/Mentions tabs; fix MemoServ READ body parsing ([13b9dc3](https://github.com/boson-chat/boson/commit/13b9dc3456326fba2112dfe25a1bbacdd809e286)), closes [#channel](https://github.com/boson-chat/boson/issues/channel)

## [0.14.0](https://github.com/boson-chat/boson/compare/v0.13.1...v0.14.0) (2026-06-12)

### Features

* **client:** structured MemoServ inbox, service routing to ~server, activity collapse ([ebdf299](https://github.com/boson-chat/boson/commit/ebdf299ac2cfac2179f4a8d45b8cd287ace0217e))

## [0.13.1](https://github.com/boson-chat/boson/compare/v0.13.0...v0.13.1) (2026-06-12)

### Bug Fixes

* use plus-addressing (reg+) for nick-claim recipient email ([3c988b2](https://github.com/boson-chat/boson/commit/3c988b222403e73f919ac44b92c1ce453ea0f21a))

## [0.13.0](https://github.com/boson-chat/boson/compare/v0.12.0...v0.13.0) (2026-06-12)

### Features

* E2E-encrypted NickServ password sync + recovery code, secure creds store, IRC services fixes ([#1](https://github.com/boson-chat/boson/issues/1)) ([aa1d280](https://github.com/boson-chat/boson/commit/aa1d280c56121742c7bb5bf92d315fa31159cceb))

## [0.12.0](https://github.com/boson-chat/boson/compare/v0.11.0...v0.12.0) (2026-06-01)

### Features

* AccountService refactor + framework detector + e2e infra ([1c8ec0a](https://github.com/boson-chat/boson/commit/1c8ec0a21f75d9f0e3450474de920864939c9ac1))

## [0.11.0](https://github.com/boson-chat/boson/compare/v0.10.2...v0.11.0) (2026-05-29)

### Features

* IRC services integration — auto-identify, MemoServ inbox, advanced panel ([73d33e9](https://github.com/boson-chat/boson/commit/73d33e93c9aae8afc2df80f07c077b5ba031cbf8))

## [0.10.2](https://github.com/boson-chat/boson/compare/v0.10.1...v0.10.2) (2026-05-28)

### Bug Fixes

* **client:** cold-start deep-link race — buffer + renderer dedupe ([9d9eb0e](https://github.com/boson-chat/boson/commit/9d9eb0e25b6b7d65acb9439377cd10647084a991))

## [0.10.1](https://github.com/boson-chat/boson/compare/v0.10.0...v0.10.1) (2026-05-28)

### Bug Fixes

* **client:** handle deep-link race + transient auto-update errors ([50ad5f3](https://github.com/boson-chat/boson/commit/50ad5f37849df1d53c0bea1ffc008a89dd01346d))

## [0.10.0](https://github.com/boson-chat/boson/compare/v0.9.0...v0.10.0) (2026-05-28)

### Features

* **client:** comprehensive UI animation pass ([b75db02](https://github.com/boson-chat/boson/commit/b75db02fbdaab387a8507ec39c9ab5ff516affb2))

## [0.9.0](https://github.com/boson-chat/boson/compare/v0.8.0...v0.9.0) (2026-05-28)

### Features

* **client:** auto-update via electron-updater, GitHub Releases as source ([6cded7c](https://github.com/boson-chat/boson/commit/6cded7ced76b0942914be3139685e2990c765f6d))

## [0.8.0](https://github.com/boson-chat/boson/compare/v0.7.0...v0.8.0) (2026-05-28)

### Features

* directory refresh + auto-retry on Ergo LIST throttle ([5a0ff5c](https://github.com/boson-chat/boson/commit/5a0ff5c6788731826af1a83809cab9d2c96b34ea))

## [0.7.0](https://github.com/boson-chat/boson/compare/v0.6.0...v0.7.0) (2026-05-28)

### Features

* **backend:** SKIP_DNS_VERIFY env flag for local development ([d097a10](https://github.com/boson-chat/boson/commit/d097a10c3fb5899b6b9babd5979401c0d9df3a9a))

## [0.6.0](https://github.com/boson-chat/boson/compare/v0.5.0...v0.6.0) (2026-05-28)

### Features

* server profile editing in ServerSettings + ChipInput component ([3398898](https://github.com/boson-chat/boson/commit/33988983e098747e0d39acb32dc7e68f26b2bfba))

## [0.5.0](https://github.com/boson-chat/boson/compare/v0.4.1...v0.5.0) (2026-05-28)

### Features

* **backend:** cron subcommand — daily verify + every-15m health probes ([a3ec7f2](https://github.com/boson-chat/boson/commit/a3ec7f26a239a180c7031200de9e63f84d56e7e5))

## [0.4.1](https://github.com/boson-chat/boson/compare/v0.4.0...v0.4.1) (2026-05-28)

### Bug Fixes

* unblock signup → confirmation → directory flow + add /nick ([cdce7bd](https://github.com/boson-chat/boson/commit/cdce7bd7bcfff61a86a2e11b26d8322fe40357c9))

## [0.4.0](https://github.com/boson-chat/boson/compare/v0.3.0...v0.4.0) (2026-05-27)

### Features

* **client:** Settings → Server hosting flow for directory submission ([7677efa](https://github.com/boson-chat/boson/commit/7677efa131d97a9d41a0e586f6f16358bdeed61c))

## [0.3.0](https://github.com/boson-chat/boson/compare/v0.2.0...v0.3.0) (2026-05-27)

### Features

* DNS-TXT server verification + boson:// auth deep-link ([76a0969](https://github.com/boson-chat/boson/commit/76a0969456071e6229f3ad33c54666a2de2aa8a8))

## [0.2.0](https://github.com/boson-chat/boson/compare/v0.1.3...v0.2.0) (2026-05-27)

### Features

* website /discover directory + boson:// deep-link Join ([fd7a2a8](https://github.com/boson-chat/boson/commit/fd7a2a8c50b49a25d08d8a53a715730837cb3a28))

## [0.1.3](https://github.com/boson-chat/boson/compare/v0.1.2...v0.1.3) (2026-05-27)

### Bug Fixes

* **client:** ad-hoc sign macOS .app via afterSign hook ([270553e](https://github.com/boson-chat/boson/commit/270553eceb4d6ec43421dc3e16e934e2dc36f735))

## [0.1.2](https://github.com/boson-chat/boson/compare/v0.1.1...v0.1.2) (2026-05-27)

### Bug Fixes

* **ci:** drop invalid `--options runtime=no` from sidecar codesign ([fd6665d](https://github.com/boson-chat/boson/commit/fd6665d6b78389bd6841d97f3a69e8093bc98488))

## [0.1.1](https://github.com/boson-chat/boson/compare/v0.1.0...v0.1.1) (2026-05-27)

### Bug Fixes

* **website:** fetch latest version from GitHub releases API at runtime ([8deac2e](https://github.com/boson-chat/boson/commit/8deac2e6cdebd62e3141fa35670cd00939341dc5))

## [0.1.0](https://github.com/boson-chat/boson/compare/v0.0.3...v0.1.0) (2026-05-27)

### Features

* chat polish, away tracking, macOS install fix, website restructure ([3af45ac](https://github.com/boson-chat/boson/commit/3af45ac296a29086e62929444c44537dc87d0eb8))

## [0.0.3](https://github.com/boson-chat/boson/compare/v0.0.2...v0.0.3) (2026-05-26)

### Bug Fixes

* **release:** emit stable artifact names + direct download links ([f536dd3](https://github.com/boson-chat/boson/commit/f536dd38ede174121fcb0d0b479d5c7c3b2ed498))

## [0.0.2](https://github.com/boson-chat/boson/compare/v0.0.1...v0.0.2) (2026-05-26)

### Bug Fixes

* **website:** deploy via Workers Static Assets instead of Pages ([0d517b9](https://github.com/boson-chat/boson/commit/0d517b94a9d2b332152871ec95dcb5ea34891ee8))
