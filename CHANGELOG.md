## [0.21.1](https://github.com/eqty-dao/ownables-js/compare/v0.21.0...v0.21.1) (2026-12-30)


### Bug Fixes

* **core:** apply public events without private chain entries ([#47](https://github.com/eqty-dao/ownables-js/issues/47)) ([eee452b](https://github.com/eqty-dao/ownables-js/commit/eee452b1a437fc3befe5489a3e066f004ba99e3b))

# [0.21.0](https://github.com/eqty-dao/ownables-js/compare/v0.20.0...v0.21.0) (2026-12-25)


### Features

* support package-defined NFT contract calls and quotes ([22a3a4d](https://github.com/eqty-dao/ownables-js/commit/22a3a4d6f756a0ec64e6d8a4c01cd47aa72e5a6f))

# [0.20.0](https://github.com/eqty-dao/ownables-js/compare/v0.19.0...v0.20.0) (2026-12-21)


### Features

* support automatic NFT Ownable issuance and transfers ([a6647e6](https://github.com/eqty-dao/ownables-js/commit/a6647e66526dea41deb42a24298c6fcd9a3bf9ec))

# [0.19.0](https://github.com/eqty-dao/ownables-js/compare/v0.18.0...v0.19.0) (2026-12-06)


### Features

* restore NFT identity across Ownables libraries ([2ce2144](https://github.com/eqty-dao/ownables-js/commit/2ce21445126b2dfaad096f14cde2358ff113c7f9))

# [0.18.0](https://github.com/eqty-dao/ownables-js/compare/v0.17.0...v0.18.0) (2026-11-30)


### Features

* remove remaining ownable lock capabilities ([39e8345](https://github.com/eqty-dao/ownables-js/commit/39e8345fde9bbbc8f30ad9891e8ea95e9e671408))

# [0.17.0](https://github.com/eqty-dao/ownables-js/compare/v0.16.0...v0.17.0) (2026-11-27)


### Features

* **platform-browser:** retrieve scoped Hub anchor evidence ([0c7e7c4](https://github.com/eqty-dao/ownables-js/commit/0c7e7c478b97bd355ff49df3bbb87949fa22db16))

# [0.16.0](https://github.com/eqty-dao/ownables-js/compare/v0.15.0...v0.16.0) (2026-11-25)


### Bug Fixes

* **platform-browser:** reject unsupported hub networks ([cdf91d3](https://github.com/eqty-dao/ownables-js/commit/cdf91d3829e279c3e2fac8b7e95f8e74baf92eaf))


### Features

* **platform-browser:** scope hub routes to base network ([8164bd4](https://github.com/eqty-dao/ownables-js/commit/8164bd4e7e4fa97f9b12b51be900e067e7fbf794))

# [0.15.0](https://github.com/eqty-dao/ownables-js/compare/v0.14.4...v0.15.0) (2026-11-24)


### Bug Fixes

* **browser:** bound relay archive scans and require signed imports ([6e9843b](https://github.com/eqty-dao/ownables-js/commit/6e9843b7406509a4c17d7e1c9ad9ed91b1046e52))


### Features

* **browser:** import CID-addressed Ownable attachments ([50ad8bf](https://github.com/eqty-dao/ownables-js/commit/50ad8bfd1b1f55a22bfbb5d8cbc9344849d8fdaa))
* **core:** bound outer Ownable bundle decompression ([8703b5a](https://github.com/eqty-dao/ownables-js/commit/8703b5ac2017ec0f647fa1010f9b2701884d34af))
* **core:** encode flat consumption proof attachments ([a0a2fcc](https://github.com/eqty-dao/ownables-js/commit/a0a2fccb15cbe9ba48ae11f8ae8f58f47252624d))
* **core:** keep proof attachments out of static package identity ([486bdd4](https://github.com/eqty-dao/ownables-js/commit/486bdd4d9b774c4b11574a77b9a2c82de00a55e9))
* **core:** verify signed consumption proofs before ingest ([03e0923](https://github.com/eqty-dao/ownables-js/commit/03e0923f0b9dff59b77e66a74d690da14759c9ff))
* **viem:** verify canonical consumption anchor and public logs ([c3b4b59](https://github.com/eqty-dao/ownables-js/commit/c3b4b599070ec3e0821334ae782c6de37c540407))

## [0.14.4](https://github.com/eqty-dao/ownables-js/compare/v0.14.3...v0.14.4) (2026-11-17)


### Bug Fixes

* **browser:** avoid copying Hub upload bytes ([bf31c13](https://github.com/eqty-dao/ownables-js/commit/bf31c13d6b3a38da9127c24c466084b5422df612))

## [0.14.3](https://github.com/eqty-dao/ownables-js/compare/v0.14.2...v0.14.3) (2026-11-16)


### Bug Fixes

* **browser:** serialize IndexedDB schema upgrades ([3815646](https://github.com/eqty-dao/ownables-js/commit/3815646c916a152350d84dfbab48b5aaf99a87fc))

## [0.14.2](https://github.com/eqty-dao/ownables-js/compare/v0.14.1...v0.14.2) (2026-11-13)


### Bug Fixes

* **release:** keep CI publication on the current release line ([1072228](https://github.com/eqty-dao/ownables-js/commit/1072228a95f5636b99df4ccaa2c27f005706f783))

## [0.14.1](https://github.com/eqty-dao/ownables-js/compare/v0.14.0...v0.14.1) (2026-11-10)


### Bug Fixes

* **release:** accept npm 12 pack metadata ([b67c07d](https://github.com/eqty-dao/ownables-js/commit/b67c07d59c296bc6dea6cb1cda5d407c4b865610))
* **release:** build and publish exact clean artifacts ([fcb6e82](https://github.com/eqty-dao/ownables-js/commit/fcb6e823f8e28b353cb7c518447ab44e6f528ddf))
* **release:** lock and validate reproducible builds ([e2554be](https://github.com/eqty-dao/ownables-js/commit/e2554be86ea34b1f98eb5559dfdef8b13d8d17bb))
* **release:** remap temporary Rust source paths ([5a4ac1a](https://github.com/eqty-dao/ownables-js/commit/5a4ac1a9c81b66106ed3ee0ff2a30f19b4470d11))

# [0.14.0](https://github.com/eqty-dao/ownables-js/compare/v0.13.0...v0.14.0) (2026-11-02)

### Features

- **platform-browser:** model Hub upload lifecycle ([3078d94](https://github.com/eqty-dao/ownables-js/commit/3078d94fab9441a52c947f3f3f8d3903c4fdca1b))

## [0.13.0](https://github.com/eqty-dao/ownables-js/compare/v0.12.1...v0.13.0) (2026-10-29)

### Changes

- Remove Lockable NFT, authority and unlock APIs ([1e76f78](https://github.com/eqty-dao/ownables-js/commit/1e76f78ca0e7764c69874eb622ba809eeb0f7cf0)).
- Remove NFT identity fields from builder inputs, core types, Hub upload responses and dossier schemas ([86f549a](https://github.com/eqty-dao/ownables-js/commit/86f549a22ee19861e18414ca4cf6eb4c0df407e9)).
- Publish prebuilt workspace packages with concrete internal dependencies ([cc79152](https://github.com/eqty-dao/ownables-js/commit/cc79152d0a14103c411efa3baf6ce29a2d093880)).

## [0.12.1](https://github.com/eqty-dao/ownables-js/compare/v0.12.0...v0.12.1) (2026-10-26)

### Bug Fixes

- retain address normalization for anchor validation ([96237c9](https://github.com/eqty-dao/ownables-js/commit/96237c9f4c6a9f956e27e72932b93dfc3f4e6412))

# [0.12.0](https://github.com/eqty-dao/ownables-js/compare/v0.11.1...v0.12.0) (2026-10-26)

### Features

- **platform-browser:** use canonical Hub routes ([ee0d45b](https://github.com/eqty-dao/ownables-js/commit/ee0d45bfa15d157b2a6568d8e924a2fdd125b650))

## [0.11.1](https://github.com/eqty-dao/ownables-js/compare/v0.11.0...v0.11.1) (2026-10-26)

### Bug Fixes

- **adapter-viem:** encode public event bytes for viem ([#9](https://github.com/eqty-dao/ownables-js/issues/9)) ([78042db](https://github.com/eqty-dao/ownables-js/commit/78042dbd20c2a53ef6eaf914d3cd4452931aac13))

# [0.11.0](https://github.com/eqty-dao/ownables-js/compare/v0.10.0...v0.11.0) (2026-10-26)

### Features

- **core:** apply submitted public events immediately ([#8](https://github.com/eqty-dao/ownables-js/issues/8)) ([d98c43c](https://github.com/eqty-dao/ownables-js/commit/d98c43c5b28f25dcb48fed6f80bf5cc2cc25f6a0))

# [0.10.0](https://github.com/eqty-dao/ownables-js/compare/v0.9.1...v0.10.0) (2026-08-15)

### Features

- document class-based service migration ([04252b1](https://github.com/eqty-dao/ownables-js/commit/04252b10ec265033ac0394efbcb85595786ee4d8))

## [0.9.1](https://github.com/eqty-dao/ownables-js/compare/v0.9.0...v0.9.1) (2026-08-15)

### Bug Fixes

- close service boundary QC findings ([d6dc668](https://github.com/eqty-dao/ownables-js/commit/d6dc668defdf58b03d412f85dd6d0afc26982af6))
- resolve package CID utility tests ([843e957](https://github.com/eqty-dao/ownables-js/commit/843e95745b1a392460d0bb6aad3b26ed1e503a7c))

# [0.9.0](https://github.com/eqty-dao/ownables-js/compare/v0.8.1...v0.9.0) (2026-07-14)

### Bug Fixes

- use released eqty-core ([968853d](https://github.com/eqty-dao/ownables-js/commit/968853d2cf94d56a0c12897f578b3453fb141074))

### Features

- add anchor eqty allowance management ([6bab1b7](https://github.com/eqty-dao/ownables-js/commit/6bab1b7c252e84c39e4aa1b7cefdfa2b3a48f97d))
- align public-events runtime with injected anchor config ([6d24abe](https://github.com/eqty-dao/ownables-js/commit/6d24abe3d5e452f609b710127ee2254bf0966ebb))
- reconcile indexed public events from hub ([6433bc0](https://github.com/eqty-dao/ownables-js/commit/6433bc03a43f54c6e5bbd92c49a6c9928f2f890f))

## [0.8.1](https://github.com/eqty-dao/ownables-js/compare/v0.8.0...v0.8.1) (2026-06-28)

### Bug Fixes

- **platform-node:** use workspace core dep ([8edb77e](https://github.com/eqty-dao/ownables-js/commit/8edb77e2bc315aa54b4186a9410c040b7624f4f4))

# [0.8.0](https://github.com/eqty-dao/ownables-js/compare/v0.7.0...v0.8.0) (2026-06-28)

### Bug Fixes

- **builder:** stage dossier bundle for publication ([a087c1f](https://github.com/eqty-dao/ownables-js/commit/a087c1f8f2ce9b302694fcc80c27f083248f8c04))
- **dossier:** finalize internal package publication ([ac5ab3b](https://github.com/eqty-dao/ownables-js/commit/ac5ab3bd5db582df95f6b462b3cca3398af3e3ca))

### Features

- **dossier:** finalize builder and attachment updates ([2df4e0d](https://github.com/eqty-dao/ownables-js/commit/2df4e0d4980c603c3ac6e7a7c4e26c6bfd5a9e4b))
- implement dossier attachment and close flow ([971e222](https://github.com/eqty-dao/ownables-js/commit/971e222e9ca5b5b4434b592c95962c22e1ba4519))
- **service-boundary:** publish shared dossier services ([3db0c4e](https://github.com/eqty-dao/ownables-js/commit/3db0c4eb4bc3cbb8595d528f4cc391318822b476))

# [0.7.0](https://github.com/eqty-dao/ownables-js/compare/v0.6.1...v0.7.0) (2026-06-18)

### Bug Fixes

- add authority API and QC remediations ([3be265b](https://github.com/eqty-dao/ownables-js/commit/3be265b8162e584424b5365fdd44ecc78f9bf671))
- **core:** make package-root ESM imports node24-resolvable ([0bead1a](https://github.com/eqty-dao/ownables-js/commit/0bead1a8ecc0b8c9d7f03bf88a3573b404a18210))
- **core:** preserve partial replay progress for stale classification ([fbb3ba9](https://github.com/eqty-dao/ownables-js/commit/fbb3ba9d944531504cb25342acad02ac718dadfc))
- **platform-node:** make core dependency consumable via portal ([51bc397](https://github.com/eqty-dao/ownables-js/commit/51bc3972fed8e90f78ce1ac5107e2bffb9a5779d))
- **platform-node:** restore package-root consumability ([4521552](https://github.com/eqty-dao/ownables-js/commit/452155267ad12b6b1a0c4f6eac033b300a150207))

### Features

- add replay, cid, and notify hub contracts ([b8edc55](https://github.com/eqty-dao/ownables-js/commit/b8edc554ea9d985e9302ff023b26f6f3b8010791))
- **notify:** target Reown accounts and urls ([10e13d2](https://github.com/eqty-dao/ownables-js/commit/10e13d299cdc21375a5883706f0d146692b7d9f5))

## [0.6.1](https://github.com/eqty-dao/ownables-js/compare/v0.6.0...v0.6.1) (2026-05-25)

### Bug Fixes

- yarn ([c7c66b5](https://github.com/eqty-dao/ownables-js/commit/c7c66b5a71a082c0340dd2919105f4b29c2bacb0))

# [0.6.0](https://github.com/eqty-dao/ownables-js/compare/v0.5.0...v0.6.0) (2026-05-25)

### Bug Fixes

- release ([aa9b6b8](https://github.com/eqty-dao/ownables-js/commit/aa9b6b8a6adc779089e4f7c2f4c92890b3dc25c2))
- **release:** fix rust schema generation step ([17b8a74](https://github.com/eqty-dao/ownables-js/commit/17b8a74886daf8208fd224195bef1e8efa3dca5e))
- tighten eslint config and cleanup lint issues ([e90a7a1](https://github.com/eqty-dao/ownables-js/commit/e90a7a1e192bb8198d5d5f0e5d3df4ab5234ee54))

### Features

- add public event support across runtimes ([3bda2b0](https://github.com/eqty-dao/ownables-js/commit/3bda2b0a43359821da695559d0924739f3e3c4d0))
- **platform-react-native:** add ownable persistence service and docs ([8c85e87](https://github.com/eqty-dao/ownables-js/commit/8c85e875a2c68e38e5c09865cbc7c54b3ce2ceb0))
- **platform-react-native:** add RN adapters and bridge contract ([2a581fd](https://github.com/eqty-dao/ownables-js/commit/2a581fd089ec914c73a8d94f861389145f8a102c))

## [0.5.1](https://github.com/eqty-dao/ownables-js/compare/v0.5.0...v0.5.1) (2026-04-06)

### Bug Fixes

- release ([aa9b6b8](https://github.com/eqty-dao/ownables-js/commit/aa9b6b8a6adc779089e4f7c2f4c92890b3dc25c2))
- **release:** fix rust schema generation step ([17b8a74](https://github.com/eqty-dao/ownables-js/commit/17b8a74886daf8208fd224195bef1e8efa3dca5e))

# [0.5.0](https://github.com/eqty-dao/ownables-js/compare/v0.4.0...v0.5.0) (2026-04-01)

### Features

- make builder and relay configuration explicit ([38f7ade](https://github.com/eqty-dao/ownables-js/commit/38f7ade10aa079ae0d7a873bfea2778790c40232))

# [0.4.0](https://github.com/eqty-dao/ownables-js/compare/v0.3.0...v0.4.0) (2026-03-30)

### Features

- add browser builder package and rebase ownable-static contract ([993b1e1](https://github.com/eqty-dao/ownables-js/commit/993b1e12ccde727702377cfc69859f80b376b084))

# [0.3.0](https://github.com/eqty-dao/ownables-js/compare/v0.2.0...v0.3.0) (2026-03-24)

### Features

- **core:** add consola logger adapter utility ([c860a5d](https://github.com/eqty-dao/ownables-js/commit/c860a5d6f9c830ff35e219f90a5f161ace4a6c62))

# [0.2.0](https://github.com/eqty-dao/ownables-js/compare/v0.1.0...v0.2.0) (2026-03-19)

### Features

- add ethers adapter package ([4366858](https://github.com/eqty-dao/ownables-js/commit/43668583c0be3c86df0fe903e697d3d1fdde3ba2))
- configure semantic-release with npm oidc publishing ([8cdc341](https://github.com/eqty-dao/ownables-js/commit/8cdc341de8ab874401a97154263efce27f87d77f))
- extract authority architecture into ownables-js ([82de0e9](https://github.com/eqty-dao/ownables-js/commit/82de0e9cb6cfb7c1b9769c07f3ab9fb8b68be35f))
- **notify:** add DI notify packages and deprecate relay transport ([38ab8db](https://github.com/eqty-dao/ownables-js/commit/38ab8db8523d0575201f196be47096df9b445dea))

### Reverts

- undo accidental 1.0.0 release artifacts ([22aa260](https://github.com/eqty-dao/ownables-js/commit/22aa260d9925a09e9ca8615df81878180555c9c6))

# Changelog

All notable changes to this project will be documented in this file.
