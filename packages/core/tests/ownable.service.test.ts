import { describe, expect, it, vi } from 'vitest';
import { Binary, Event, EventChain } from 'eqty-core';
import JSZip from 'jszip';
import { calculateOwnablePackageCid } from '../src/utils/calculateOwnablePackageCid';
import { calculateAttachmentCid } from '../src/utils/ownableArchive';
import { encodeStateDump } from '../src/utils/stateDump';

import OwnableService from '../src/services/Ownable.service';
import EventChainService from '../src/services/EventChain.service';
import { AnchorValidationService } from '../src/services/AnchorValidation.service';
import { PublicEventReplayService } from '../src/services/ReplayAuthority.service';

const replay = new PublicEventReplayService();
const publicEventReplayKey = replay.key.bind(replay);

const basePkg = {
  title: 'Pkg',
  name: 'pkg',
  cid: 'cid-1',
  versions: [{ date: new Date(), cid: 'cid-1' }],
  isDynamic: false,
  hasMetadata: false,
  hasWidgetState: false,
  hasAttachments: false,
  isClosable: false,
  isConsumable: false,
  isConsumer: false,
  isTransferable: false,
};

describe('OwnableService', () => {
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
  const createService = (...args: any[]) =>
    new OwnableService({
      stateStore: args[0],
      eventChains: args[1],
      anchorProvider: args[2],
      packages: args[3],
      runtimeSource: args[4] ?? { getWorkerSource: () => '' },
      logger: args[5] ?? (logger as any),
      runtimeRpc: args[6] ?? { create: () => ({}) },
      replay,
    });

  const createStateStore = () => {
    const stores = new Map<string, Map<string, any>>();
    const ensure = (store: string) => {
      if (!stores.has(store)) stores.set(store, new Map());
      return stores.get(store)!;
    };
    return {
      get: vi.fn(async (store: string, key: string) => stores.get(store)?.get(key)),
      getAll: vi.fn(async (store: string) => Array.from(stores.get(store)?.values() ?? [])),
      getMap: vi.fn(async (store: string) => new Map(stores.get(store)?.entries() ?? [])),
      keys: vi.fn(async (store: string) => Array.from(stores.get(store)?.keys() ?? [])),
      set: vi.fn(async (store: string, key: string, value: any) => {
        ensure(store).set(key, value);
      }),
      setAll: vi.fn(async (data: Record<string, Record<string, any> | Map<any, any>>) => {
        for (const [store, value] of Object.entries(data)) {
          const target = ensure(store);
          if (value instanceof Map) {
            for (const [k, v] of value.entries()) target.set(String(k), v);
          } else {
            for (const [k, v] of Object.entries(value)) target.set(k, v);
          }
        }
      }),
      hasStore: vi.fn(async (store: string) => stores.has(store)),
      createStore: vi.fn(async (...names: string[]) => {
        for (const name of names) ensure(name);
      }),
      deleteStore: vi.fn(async (store: string | RegExp) => {
        const keys = Array.from(stores.keys());
        for (const key of keys) {
          if (
            (typeof store === 'string' && key === store) ||
            (store instanceof RegExp && store.test(key))
          ) {
            stores.delete(key);
          }
        }
      }),
      delete: vi.fn(async (store: string, key: string) => {
        stores.get(store)?.delete(key);
      }),
      _stores: stores,
    };
  };

  it('tracks rpc readiness and throws when missing rpc', () => {
    const service = createService({} as any, { anchoring: false } as any, {} as any, {} as any);

    expect(service.isReady('id-1')).toBe(false);
    expect(() => service.rpc('id-1')).toThrow('No RPC for ownable id-1');
  });

  it('creates chain without signing when package is static and anchoring disabled', async () => {
    const eqty = {
      address: '0x1111111111111111111111111111111111111111',
      chainId: 84532,
      sign: vi.fn(),
      anchor: vi.fn(),
      submitAnchors: vi.fn(),
    };
    const service = createService(
      {} as any,
      { anchoring: false, loadAll: vi.fn().mockResolvedValue([]) } as any,
      eqty as any,
      {} as any
    );

    const result = await service.create(basePkg as any);

    expect(result.chain).toBeDefined();
    expect(eqty.sign).not.toHaveBeenCalled();
    expect(eqty.anchor).not.toHaveBeenCalled();
  });

  it('signs the NFT contract reference before minting without a token ID', async () => {
    const eqty = {
      address: '0x1111111111111111111111111111111111111111',
      chainId: 84532,
      sign: vi.fn((event: Event) =>
        event.signWith({
          getAddress: async () => eqty.address,
          signTypedData: async () => `0x${'ab'.repeat(65)}`,
        })
      ),
      anchor: vi.fn(),
      submitAnchors: vi.fn(),
    };
    const service = createService(
      {} as any,
      { anchoring: false } as any,
      eqty as any,
      { info: () => basePkg } as any
    );
    const nft = { network: 'eip155:84532', address: '0x2222222222222222222222222222222222222222' };
    const result = await service.create(basePkg as any, undefined, { nft });
    const event = eqty.sign.mock.calls[0][0];
    expect(event.parsedData).toMatchObject({ ownable_id: result.chain.id, nft });
    expect(Object.keys(event.parsedData.nft).sort()).toEqual(['address', 'network']);
    expect(eqty.anchor).toHaveBeenCalledOnce();
    expect(eqty.submitAnchors).toHaveBeenCalledOnce();
  });

  it('rejects a caller-supplied NFT address that differs from package metadata before signing', async () => {
    const eqty = { sign: vi.fn() };
    const service = createService(
      {} as any,
      {} as any,
      eqty as any,
      {
        info: () => ({ ...basePkg, contractActions: { abi: 'nft-abi.json' } }),
        getAssetAsText: async () =>
          JSON.stringify({ nft: { network: 'eip155:84532', address: '0x' + '11'.repeat(20) } }),
      } as any
    );
    await expect(
      service.create(basePkg as any, undefined, {
        nft: { network: 'eip155:84532', address: '0x' + '22'.repeat(20) },
      })
    ).rejects.toThrow(/package deployment metadata/);
    expect(eqty.sign).not.toHaveBeenCalled();
  });

  it('terminates rpc when clearing', () => {
    const service = createService({} as any, { anchoring: false } as any, {} as any, {} as any);
    const rpc = { terminate: vi.fn() } as any;

    (service as any)._rpc.set('id-1', rpc);
    service.clearRpc('id-1');
    expect(rpc.terminate).toHaveBeenCalledTimes(1);
  });

  it('returns undefined from submitAnchors when anchoring is disabled', async () => {
    const service = createService(
      {} as any,
      { anchoring: false } as any,
      { submitAnchors: vi.fn() } as any,
      {} as any
    );

    await expect(service.submitAnchors()).resolves.toBeUndefined();
  });

  it('submits anchors when anchoring is enabled', async () => {
    const eqty = { submitAnchors: vi.fn().mockResolvedValue('0xtx') };
    const service = createService({} as any, { anchoring: true } as any, eqty as any, {} as any);

    await expect(service.submitAnchors()).resolves.toBe('0xtx');
    expect(eqty.submitAnchors).toHaveBeenCalledTimes(1);
  });

  it('returns false from canConsume when package is not consumer', async () => {
    const service = createService(
      {} as any,
      {} as any,
      {} as any,
      { info: vi.fn().mockReturnValue({ isConsumer: false }) } as any
    );

    const consumer = { chain: { id: 'c1', state: { hex: '0x1' } }, package: 'pkg-1' } as any;
    const ok = await service.canConsume(consumer, { ownable_type: 'x', issuer: 'y' } as any);
    expect(ok).toBe(false);
  });

  it('returns false from canConsume when state dump is unavailable', async () => {
    const service = createService(
      {} as any,
      { getStateDump: vi.fn().mockResolvedValue(null) } as any,
      {} as any,
      { info: vi.fn().mockReturnValue({ isConsumer: true }) } as any
    );

    const consumer = { chain: { id: 'c1', state: { hex: '0x1' } }, package: 'pkg-1' } as any;
    const ok = await service.canConsume(consumer, { ownable_type: 'x', issuer: 'y' } as any);
    expect(ok).toBe(false);
  });

  it('returns true from canConsume when query confirms consumer relationship', async () => {
    const eventChains = {
      getStateDump: vi.fn().mockResolvedValue([['k', 'v']]),
    };
    const service = createService(
      {} as any,
      eventChains as any,
      {} as any,
      { info: vi.fn().mockReturnValue({ isConsumer: true }) } as any
    );
    (service as any)._rpc.set('c1', {
      query: vi.fn().mockResolvedValue(true),
    });

    const ok = await service.canConsume(
      { chain: { id: 'c1', state: { hex: '0x1' } }, package: 'pkg-1' } as any,
      { ownable_type: 'x', issuer: 'y' } as any
    );
    expect(ok).toBe(true);
  });

  it('returns false from canConsume when rpc query throws', async () => {
    const eventChains = {
      getStateDump: vi.fn().mockResolvedValue([['k', 'v']]),
    };
    const service = createService(
      {} as any,
      eventChains as any,
      {} as any,
      { info: vi.fn().mockReturnValue({ isConsumer: true }) } as any
    );
    (service as any)._rpc.set('c1', {
      query: vi.fn().mockRejectedValue(new Error('query failed')),
    });

    const ok = await service.canConsume(
      { chain: { id: 'c1', state: { hex: '0x1' } }, package: 'pkg-1' } as any,
      { ownable_type: 'x', issuer: 'y' } as any
    );
    expect(ok).toBe(false);
  });

  it('stores chain state via initStore and retries transient write failures', async () => {
    const stateStore = createStateStore();
    let failOnce = true;
    stateStore.setAll.mockImplementationOnce(async () => {
      if (failOnce) {
        failOnce = false;
        throw new Error('temporary write failure');
      }
    });
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    const service = createService(
      stateStore as any,
      {} as any,
      {} as any,
      {
        info: vi.fn().mockImplementation((_pkg: string, hash?: string) => ({
          keywords: ['k1'],
          uniqueMessageHash: hash ?? 'h1',
        })),
      } as any
    );

    await service.initStore(chain, 'cid-1', 'msg-1', [['k', 'v']] as any);

    expect(stateStore.createStore).toHaveBeenCalled();
    expect(stateStore.setAll).toHaveBeenCalled();
    expect(await stateStore.get(`ownable:${chain.id}`, 'state')).toBe(chain.state.hex);
  });

  it('executes rpc message, signs event, and stores resulting state', async () => {
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    const sign = vi.fn();
    const service = createService(
      createStateStore() as any,
      { getStateDump: vi.fn().mockResolvedValue(null) } as any,
      { address: '0xabc', sign } as any,
      {} as any
    );
    const rpc = {
      execute: vi.fn().mockResolvedValue({ state: [['k', 'v']] }),
    };
    (service as any)._rpc.set(chain.id, rpc);
    const storeSpy = vi.spyOn(service as any, 'writeChain').mockResolvedValue(undefined as any);

    const msg = { ping: true } as any;
    const result = await service.execute(chain, msg, [] as any);

    expect(result).toEqual([['k', 'v']]);
    expect(rpc.execute).toHaveBeenCalledTimes(1);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(storeSpy).toHaveBeenCalledOnce();
  });

  it('signs execute events with attachments when provided', async () => {
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    const sign = vi.fn();
    const service = createService(
      createStateStore() as any,
      { getStateDump: vi.fn().mockResolvedValue(null) } as any,
      { address: '0xabc', sign } as any,
      {} as any
    );
    const rpc = {
      execute: vi.fn().mockResolvedValue({ state: [['k', 'v']] }),
    };
    (service as any)._rpc.set(chain.id, rpc);
    vi.spyOn(service as any, 'writeChain').mockResolvedValue(undefined as any);

    const attachment = new File(['hello world'], 'passport.pdf', {
      type: 'application/pdf',
    });

    await service.execute(chain, { ping: true } as any, [] as any, undefined, [
      { name: 'passport.pdf', file: attachment },
    ]);

    const event = sign.mock.calls[0]?.[0];
    expect(event.attachments).toHaveLength(1);
    expect(event.attachments[0]?.name).toBe('passport.pdf');
    expect(event.attachments[0]?.mediaType).toBe('application/pdf');
    expect(Array.from(event.attachments[0]?.data ?? [])).toEqual(
      Array.from(new Uint8Array(await attachment.arrayBuffer()))
    );
  });

  it('applies event chain and handles instantiate/execute/register/ingest contexts', async () => {
    const service = createService(
      {
        hasStore: vi.fn().mockResolvedValue(false),
        keys: vi.fn().mockResolvedValue([]),
      } as any,
      {} as any,
      { address: '0xabc' } as any,
      {} as any
    );
    const rpc = {
      instantiate: vi.fn().mockResolvedValue({ state: [['s1', 1]] }),
      execute: vi.fn().mockResolvedValue({ state: [['s2', 2]] }),
      register: vi.fn().mockResolvedValue({ state: [['s3', 3]] }),
      ingest: vi.fn().mockResolvedValue({ state: [['s4', 4]] }),
    };
    const chain = {
      id: 'chain-apply',
      events: [
        {
          parsedData: { '@context': 'instantiate_msg.json', foo: 1 },
          signerAddress: '0x1',
          hash: { hex: '0x1' },
        },
        {
          parsedData: { '@context': 'execute_msg.json', bar: 2 },
          signerAddress: '0x2',
          hash: { hex: '0x2' },
        },
        {
          parsedData: {
            '@context': 'register_msg.json',
            source: '0xabc',
            eventType: 'x',
            data: `0x${'11'.repeat(4)}`,
            blockNumber: 1,
            transactionHash: `0x${'22'.repeat(32)}`,
            transactionIndex: 0,
            logIndex: 1,
          },
          signerAddress: '0x3',
          hash: { hex: '0x3' },
        },
        {
          parsedData: {
            '@context': 'ingest_msg.json',
            source: { id: 'src-1', owner: 'owner-1', issuer: 'issuer-1' },
            eventType: 'consume',
            attributes: { a: 1 },
          },
          signerAddress: '0x4',
          hash: { hex: '0x4' },
        },
      ],
    } as any;
    (service as any)._rpc.set(chain.id, rpc);

    const state = await service.apply(chain, [] as any);
    expect(state).toEqual([['s4', 4]]);
    expect(rpc.instantiate).toHaveBeenCalledTimes(1);
    expect(rpc.execute).toHaveBeenCalledTimes(1);
    expect(rpc.register).toHaveBeenCalledTimes(1);
    expect(rpc.ingest).toHaveBeenCalledTimes(1);
  });

  it('throws on unknown event context during apply', async () => {
    const service = createService(
      { hasStore: vi.fn().mockResolvedValue(false), keys: vi.fn().mockResolvedValue([]) } as any,
      {} as any,
      { address: '0xabc' } as any,
      {} as any
    );
    const chain = {
      id: 'chain-apply-error',
      events: [{ parsedData: { '@context': 'unknown.json' }, hash: { hex: '0x1' } }],
    } as any;
    (service as any)._rpc.set(chain.id, {
      instantiate: vi.fn(),
      execute: vi.fn(),
      register: vi.fn(),
      ingest: vi.fn(),
    });

    await expect(service.apply(chain, [] as any)).rejects.toThrow('Unknown event type');
  });

  it('binds a staged consume to the receiver, preserves ZIP bytes, and submits shared anchors once', async () => {
    const address = '0x1111111111111111111111111111111111111111';
    const signer = {
      getAddress: async () => address,
      signTypedData: async () => `0x${'ab'.repeat(65)}`,
    };
    const consumer = EventChain.create(address, 84532);
    const consumable = EventChain.create(address, 84532);
    const wasm = new Uint8Array([1, 2, 3]);
    const wasmPath = 'ownable_bg.wasm';
    const cid = await calculateOwnablePackageCid([{ path: wasmPath, content: wasm }]);
    const zip = () => new JSZip().file(wasmPath, wasm);
    for (const chain of [consumer, consumable]) {
      await new Event({
        '@context': 'instantiate_msg.json',
        ownable_id: chain.id,
        network_id: chain.networkId,
        package: cid,
      })
        .addTo(chain)
        .signWith(signer);
    }
    const initialConsumer = EventChain.from(consumer.toJSON());
    const initialConsumable = EventChain.from(consumable.toJSON());
    const stateStore = createStateStore();
    const eventChains = {
      getStateDump: vi.fn().mockResolvedValue([['state', 1]]),
      anchoring: true,
    };
    const eqty = {
      address,
      sign: vi.fn((event: Event) => event.signWith(signer)),
      anchor: vi.fn(),
      submitAnchors: vi.fn().mockResolvedValue('0xtx'),
    };
    const service = createService(stateStore, eventChains, eqty, { zip: vi.fn(zip) });
    const rpcConsumer = { ingest: vi.fn().mockResolvedValue({ state: [['consumer', 1]] }) };
    const rpcConsumable = {
      execute: vi.fn().mockResolvedValue({
        events: [{ type: 'consume', attributes: { any: 'value' } }],
        state: [['consumable', 1]],
      }),
      query: vi.fn().mockResolvedValue({ owner: 'owner-1', issuer: 'issuer-1' }),
    };
    (service as any)._rpc.set(consumer.id, rpcConsumer);
    (service as any)._rpc.set(consumable.id, rpcConsumable);
    const attachments = new Map();
    (service as any).consumption = {
      putAttachment: async (hash: string, bytes: Uint8Array) => attachments.set(hash, bytes),
      getAttachment: async (hash: string) => attachments.get(hash),
    };

    eqty.sign
      .mockImplementationOnce((event) => event.signWith(signer))
      .mockRejectedValueOnce(new Error('Signing cancelled'));
    await expect(service.consume(consumer, consumable)).rejects.toThrow('Signing cancelled');
    expect(consumer.latestHash.hex).toBe(initialConsumer.latestHash.hex);
    expect(consumable.latestHash.hex).toBe(initialConsumable.latestHash.hex);
    expect(attachments.size).toBe(0);
    expect(stateStore.setAll).not.toHaveBeenCalled();
    expect(eqty.anchor).not.toHaveBeenCalled();
    eqty.sign.mockClear();
    rpcConsumer.ingest.mockClear();
    rpcConsumable.execute.mockClear();

    await Promise.all([
      service.consume(consumer, consumable),
      service.consume(initialConsumer, initialConsumable),
    ]);
    const consumeEvent = consumable.events.at(-1)!;
    expect(consumeEvent.parsedData.consume).toEqual({ consumer_id: consumer.id });
    expect(rpcConsumable.execute).toHaveBeenCalledExactlyOnceWith(
      { consume: { consumer_id: consumer.id } },
      { sender: address, funds: [] },
      [['state', 1]]
    );
    const signedClaim = consumer.events.at(-1)!.parsedData;
    expect(signedClaim.source.cid).toEqual(expect.any(String));
    expect(rpcConsumer.ingest).toHaveBeenCalledExactlyOnceWith(
      {
        type: 'consume',
        source: {
          id: consumable.id,
          owner: 'owner-1',
          issuer: 'issuer-1',
          event: consumeEvent.hash.hex,
        },
        target: { id: consumer.id },
        attributes: { any: 'value' },
      },
      { sender: address, funds: [] },
      [['state', 1]]
    );
    expect(eqty.sign).toHaveBeenCalledTimes(2);
    expect(eqty.anchor).toHaveBeenCalledTimes(1);
    expect(eqty.anchor.mock.calls[0]).toHaveLength(2);
    expect(stateStore.setAll).toHaveBeenCalledTimes(1);
    expect(await stateStore.get(`ownable:${consumable.id}`, 'isConsumed')).toBe(true);
    expect(initialConsumer.latestHash.hex).toBe(consumer.latestHash.hex);
    const anchorStatusKey = `consume-anchor:${consumer.latestHash.hex}`;
    const receiverStore = `ownable:${consumer.id}`;
    expect(eqty.submitAnchors).toHaveBeenCalledTimes(1);
    expect(await stateStore.get(receiverStore, anchorStatusKey)).toBe('submitted');

    // Simulate an interruption after the local commit but before anchor submission was recorded.
    await stateStore.set(receiverStore, anchorStatusKey, 'pending');
    const afterReload = createService(stateStore, eventChains, eqty, { zip: vi.fn(zip) });
    (afterReload as any).consumption = {
      verifyAnchors: async (chain: EventChain) => {
        const entry = chain.anchorMap.at(-1)!;
        return {
          details:
            chain.id === consumable.id
              ? {
                  [entry.key.hex]: {
                    verified: true,
                    value: entry.value.hex,
                    transactionHash: '0xexisting',
                  },
                }
              : {},
        };
      },
    };
    await afterReload.consume(initialConsumer, initialConsumable);
    expect(eqty.anchor).toHaveBeenCalledTimes(2);
    expect(eqty.anchor.mock.calls[1]).toEqual([consumer.anchorMap.at(-1)]);
    expect(await stateStore.get(receiverStore, anchorStatusKey)).toBe('submitted');
    expect(rpcConsumable.execute).toHaveBeenCalledTimes(1);

    const archive = await service.zip(consumer);
    const chain = JSON.parse(await archive.file('chain.json')!.async('string'));
    expect(chain.events[1]).not.toHaveProperty('attachments');
    expect(
      await archive.file(`attachments/${signedClaim.source.cid}`)!.async('uint8array')
    ).toEqual(attachments.get(signedClaim.source.cid));
  });

  it('stores signed Dossier file bytes once by CID and exports the flat attachment', async () => {
    const address = '0x1111111111111111111111111111111111111111';
    const signer = {
      getAddress: async () => address,
      signTypedData: async () => `0x${'ab'.repeat(65)}`,
    };
    const stateStore = createStateStore();
    const eqty = { address, sign: vi.fn((event: Event) => event.signWith(signer)) };
    const service = createService(stateStore, { anchoring: false }, eqty, {
      zip: async () => new JSZip(),
    });
    const chain = EventChain.create(address, 84532);
    await new Event({ '@context': 'instantiate_msg.json', package: 'package-cid' })
      .addTo(chain)
      .signWith(signer);
    (service as any)._rpc.set(chain.id, { execute: vi.fn().mockResolvedValue({ state: [] }) });
    const bytes = Uint8Array.of(10, 20, 30);
    const cid = await calculateAttachmentCid(bytes);
    const file = new File([bytes], 'notes.txt', { type: 'text/plain' });
    const cache = new Map<string, Uint8Array>();
    const putAttachment = vi.fn(async (cid, bytes) => {
      cache.set(cid, bytes);
    });
    (service as any).eventChains.getStateDump = vi.fn().mockResolvedValue(null);
    (service as any).consumption = { putAttachment, getAttachment: async (cid) => cache.get(cid) };
    const msg = { attach: { attachments: [{ cid, name: file.name }] } };

    await service.execute(chain, msg, [], undefined, [{ name: cid, file }]);
    expect(chain.events.at(-1)?.attachments).toEqual([]);
    expect(putAttachment).toHaveBeenCalledExactlyOnceWith(cid, bytes, 'text/plain');
    const archive = await service.zip(chain);
    expect(await archive.file(`attachments/${cid}`)!.async('uint8array')).toEqual(bytes);
  });

  it('initializes rpc with package assets and persists initial store', async () => {
    const rpc = {
      initialize: vi.fn().mockResolvedValue(undefined),
      terminate: vi.fn(),
      setWidgetWindow: vi.fn(),
    };
    const runtimeRpc = { create: vi.fn().mockReturnValue(rpc) };
    const service = createService(
      createStateStore() as any,
      {} as any,
      {} as any,
      {
        getAsset: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]).buffer),
      } as any,
      { getWorkerSource: () => '/*worker*/' } as any,
      undefined as any,
      runtimeRpc as any
    );
    const chain = { id: 'chain-init', events: [] } as any;
    const applySpy = vi.spyOn(service, 'apply').mockResolvedValue([['k', 'v']] as any);
    const initStoreSpy = vi.spyOn(service, 'initStore').mockResolvedValue(undefined as any);

    await service.init(chain, 'cid-1', 'msg-1');

    expect(runtimeRpc.create).toHaveBeenCalledWith('chain-init');
    expect(rpc.initialize).toHaveBeenCalledTimes(1);
    expect(applySpy).toHaveBeenCalledWith(chain, []);
    expect(initStoreSpy).toHaveBeenCalledWith(chain, 'cid-1', 'msg-1', [['k', 'v']]);
  });

  it('throws when consume state is mismatched', async () => {
    const service = createService(
      createStateStore(),
      { getStateDump: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce([]) } as any,
      { address: '0xabc' } as any,
      {} as any
    );
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);

    const source = EventChain.create('0x2222222222222222222222222222222222222222', 84532);
    await expect(service.consume(chain, source)).rejects.toThrow('State mismatch for consume');
    await expect(service.consume(chain, chain)).rejects.toThrow('An Ownable cannot consume itself');
  });

  it('delegates loadAll/delete/deleteAll to event chain service', async () => {
    const eventChains = {
      loadAll: vi.fn().mockResolvedValue([{ id: '1' }]),
      delete: vi.fn().mockResolvedValue(undefined),
      deleteAll: vi.fn().mockResolvedValue(undefined),
      anchoring: false,
    };
    const service = createService({} as any, eventChains as any, {} as any, {} as any);

    await expect(service.loadAll()).resolves.toEqual([{ id: '1' }]);
    await service.delete('id-1');
    await service.deleteAll();

    expect(eventChains.delete).toHaveBeenCalledWith('id-1');
    expect(eventChains.deleteAll).toHaveBeenCalledTimes(1);
  });

  it('retries store writes and throws after repeated verification mismatch', async () => {
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    const stateStore = {
      get: vi
        .fn()
        .mockImplementation(async (_store: string, key: string) =>
          key === 'state' ? 'different' : undefined
        ),
      setAll: vi.fn().mockResolvedValue(undefined),
    };
    const service = createService(
      stateStore as any,
      { anchoring: false } as any,
      { anchor: vi.fn() } as any,
      {} as any
    );

    await expect(service.store(chain, [['k', 'v']] as any)).rejects.toThrow(
      'Operation failed after 3 attempts'
    );
    expect(stateStore.setAll).toHaveBeenCalled();
  });

  it('queues anchors in store when anchoring is enabled', async () => {
    const stateStore = createStateStore();
    const chain = {
      id: 'chain-anchor',
      state: { hex: '0xnew-state' },
      latestHash: { hex: `0x${'f'.repeat(64)}` },
      events: [{}, {}],
      toJSON: () => ({ id: 'chain-anchor', events: [{}, {}] }),
      startingAfter: vi.fn().mockReturnValue({
        events: [{}],
        anchorMap: [
          {
            key: Binary.fromHex(`0x${'1'.repeat(64)}`),
            value: Binary.fromHex(`0x${'0'.repeat(64)}`),
          },
        ],
      }),
    } as any;
    await stateStore.createStore(`ownable:${chain.id}`);
    await stateStore.set(`ownable:${chain.id}`, 'latestHash', `0x${'e'.repeat(64)}`);
    await stateStore.set(`ownable:${chain.id}`, 'state', 'old-state');

    const eqty = { anchor: vi.fn(), address: '0xabc' };
    const service = createService(
      stateStore as any,
      { anchoring: true } as any,
      eqty as any,
      {} as any
    );

    await service.store(chain, [['k', 'v']] as any);
    expect(chain.startingAfter).toHaveBeenCalled();
    expect(eqty.anchor).toHaveBeenCalled();
  });

  it('skips initStore write when store already exists', async () => {
    const stateStore = createStateStore();
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    await stateStore.createStore(`ownable:${chain.id}`);
    const service = createService(
      stateStore as any,
      {} as any,
      {} as any,
      { info: vi.fn().mockReturnValue({ keywords: [] }) } as any
    );

    await service.initStore(chain, 'cid-1', 'msg-1', [['k', 'v']] as any);
    expect(stateStore.setAll).not.toHaveBeenCalled();
  });

  it('initializes the runtime state dump without reading legacy state entries', async () => {
    const stateStore = createStateStore();
    stateStore.getAll.mockResolvedValue([]);
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    const service = createService(
      stateStore as any,
      {} as any,
      {} as any,
      { info: vi.fn().mockReturnValue({ keywords: [] }) } as any
    );

    await expect(
      service.initStore(chain, 'cid-1', 'msg-1', [['k', 'v']] as any)
    ).resolves.toBeUndefined();
  });

  it('zips ownable chain and rejects empty chains', async () => {
    const zip = { file: vi.fn() };
    const service = createService(
      {} as any,
      {} as any,
      {} as any,
      {
        zip: vi.fn(async () => zip),
      } as any
    );
    const chain = {
      events: [{ parsedData: { package: 'cid-1' } }],
      toJSON: () => ({ id: 'chain-1', events: [{}] }),
    } as any;

    await expect(service.zip({ events: [] } as any)).rejects.toThrow(
      'Cannot zip an empty ownable chain'
    );
    await expect(service.zip(chain)).resolves.toBe(zip);
    expect(zip.file).toHaveBeenCalledWith('chain.json', JSON.stringify(chain.toJSON()));
  });

  it('uses the injected runtime source and covers clearRpc noop branch', () => {
    const localLogger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const service = new OwnableService({
      stateStore: {} as any,
      eventChains: { anchoring: false } as any,
      anchorProvider: {} as any,
      packages: {} as any,
      runtimeSource: { getWorkerSource: () => 'injected' },
      runtimeRpc: { create: () => ({}) as any },
      replay,
      logger: localLogger as any,
    });

    expect((service as any).runtimeSource.getWorkerSource()).toBe('injected');
    expect(() => service.clearRpc('missing')).not.toThrow();
  });

  it('creates with anchoring and returns tx hash when anchors are submitted', async () => {
    const fakeChain = {
      id: 'chain-create',
      state: { hex: '0xstate' },
      latestHash: { hex: `0x${'1'.repeat(64)}` },
      add: vi.fn(),
      startingWith: vi.fn().mockReturnValue({ anchorMap: [{ key: 'k', value: 'v' }] }),
    } as any;
    const createSpy = vi.spyOn(EventChain, 'create').mockReturnValue(fakeChain);
    const eqty = {
      address: '0x1111111111111111111111111111111111111111',
      chainId: 84532,
      sign: vi.fn().mockResolvedValue(undefined),
      anchor: vi.fn().mockResolvedValue(undefined),
      submitAnchors: vi.fn().mockResolvedValue('0xtx'),
    };
    const service = createService({} as any, { anchoring: true } as any, eqty as any, {} as any);

    const result = await service.create({ ...basePkg, isDynamic: true } as any);
    expect(result.txHash).toBe('0xtx');
    expect(eqty.sign).toHaveBeenCalledTimes(1);
    expect(eqty.anchor).toHaveBeenCalledTimes(1);
    expect(eqty.submitAnchors).toHaveBeenCalledTimes(1);
    createSpy.mockRestore();
  });

  it('includes dossier metadata in the instantiate event payload', async () => {
    const fakeChain = {
      id: 'chain-create',
      state: { hex: '0xstate' },
      latestHash: { hex: `0x${'1'.repeat(64)}` },
      add: vi.fn(),
      startingWith: vi.fn().mockReturnValue({ anchorMap: [] }),
    } as any;
    const createSpy = vi.spyOn(EventChain, 'create').mockReturnValue(fakeChain);
    const eqty = {
      address: '0x1111111111111111111111111111111111111111',
      chainId: 84532,
      sign: vi.fn().mockResolvedValue(undefined),
      anchor: vi.fn().mockResolvedValue(undefined),
      submitAnchors: vi.fn(),
    };
    const service = createService({} as any, { anchoring: false } as any, eqty as any, {} as any);

    await service.create({
      ...basePkg,
      isDynamic: true,
      title: 'Dossier',
      description: 'A living file dossier',
      keywords: ['internal'],
    } as any);

    const signedEvent = eqty.sign.mock.calls[0]?.[0];
    expect(signedEvent?.parsedData).toEqual({
      '@context': 'instantiate_msg.json',
      ownable_id: 'chain-create',
      package: 'cid-1',
      network_id: 84532,
      keywords: ['internal'],
      name: 'Dossier',
      description: 'A living file dossier',
    });
    createSpy.mockRestore();
  });

  it('initializes with existing rpc and exercises file reader callback path', async () => {
    const runtimeRpc = { create: vi.fn() };
    const service = createService(
      createStateStore() as any,
      {} as any,
      {} as any,
      {
        getAsset: vi.fn().mockImplementation(async (_cid: string, _name: string, read: any) => {
          const reader: any = {
            result: null,
            readAsArrayBuffer: (file: any) => {
              reader.result = new Uint8Array(file).buffer;
            },
          };
          read(reader, Uint8Array.from([1, 2, 3]));
          return reader.result;
        }),
      } as any,
      undefined as any,
      undefined as any,
      runtimeRpc as any
    );
    const chain = { id: 'chain-init-2', events: [] } as any;
    (service as any)._rpc.set(chain.id, {
      terminate: vi.fn(),
      setWidgetWindow: vi.fn(),
    } as any);
    vi.spyOn(service, 'apply').mockResolvedValue([] as any);
    vi.spyOn(service, 'initStore').mockResolvedValue(undefined as any);

    await service.init(chain, 'cid-1');
    expect(runtimeRpc.create).not.toHaveBeenCalled();
  });

  it('manages snapshots: create, read latest, list, and delete', async () => {
    const stateStore = createStateStore();
    const service = createService(stateStore as any, {} as any, {} as any, {} as any);
    const chain = { id: 'snap-chain', latestHash: { hex: '0x01' } } as any;

    await (service as any).createSnapshot(chain, [['a', 1]], 0);
    chain.latestHash.hex = '0x02';
    await (service as any).createSnapshot(chain, [['b', 2]], 1);
    chain.latestHash.hex = '0x03';
    await (service as any).createSnapshot(chain, [['c', 3]], 2);
    chain.latestHash.hex = '0x04';
    await (service as any).createSnapshot(chain, [['d', 4]], 3);

    const latest = await (service as any).getLatestSnapshot(chain.id);
    expect(latest.eventIndex).toBe(3);

    const snapshots = await service.listSnapshots(chain.id);
    expect(snapshots.map((s) => s.eventIndex)).toEqual([1, 2, 3]);

    await service.deleteSnapshots(chain.id);
    await expect(service.listSnapshots(chain.id)).resolves.toEqual([]);
  });

  it('uses snapshot resume path, skips undefined events and yields between batches', async () => {
    const snapshot = {
      eventIndex: 0,
      blockHash: 'h0',
      stateDump: [['snap', 1]],
      timestamp: new Date(),
    };
    const stateStore = {
      hasStore: vi.fn().mockResolvedValue(true),
      keys: vi.fn().mockResolvedValue(['snapshot_0']),
      get: vi.fn().mockResolvedValue(snapshot),
    };
    const service = createService(
      stateStore as any,
      {} as any,
      { address: '0xabc' } as any,
      {} as any
    );
    const rpc = {
      execute: vi.fn().mockResolvedValue({ state: [['next', 1]] }),
      instantiate: vi.fn().mockResolvedValue({ state: [['init', 1]] }),
      register: vi.fn().mockResolvedValue({ state: [['ext', 1]] }),
      ingest: vi.fn().mockResolvedValue({ state: [['ingest', 1]] }),
    };
    const events = Array.from({ length: 12 }, (_, i) =>
      i === 5
        ? undefined
        : ({
            parsedData: { '@context': 'execute_msg.json', n: i },
            hash: { hex: i === 0 ? 'h0' : `h${i}` },
            signerAddress: '0x1',
          } as any)
    );
    const chain = { id: 'chain-batch', events } as any;
    (service as any)._rpc.set(chain.id, rpc);
    const timeoutSpy = vi.spyOn(global, 'setTimeout');

    const result = await service.apply(chain, [] as any);
    expect(result).toEqual([['next', 1]]);
    expect(timeoutSpy).toHaveBeenCalled();
    timeoutSpy.mockRestore();
  });

  it('creates recovery snapshot when apply fails after first event', async () => {
    const stateStore = {
      hasStore: vi.fn().mockResolvedValue(false),
      keys: vi.fn().mockResolvedValue([]),
    };
    const service = createService(
      stateStore as any,
      {} as any,
      { address: '0xabc' } as any,
      {} as any
    );
    const createSnapshotSpy = vi
      .spyOn(service as any, 'createSnapshot')
      .mockResolvedValue(undefined);
    const rpc = {
      execute: vi
        .fn()
        .mockResolvedValueOnce({ state: [['ok', 1]] })
        .mockRejectedValueOnce(new Error('boom')),
      instantiate: vi.fn(),
      register: vi.fn(),
      ingest: vi.fn(),
    };
    const chain = {
      id: 'chain-fail',
      events: [
        { parsedData: { '@context': 'execute_msg.json', a: 1 }, hash: { hex: 'h1' } },
        { parsedData: { '@context': 'execute_msg.json', a: 2 }, hash: { hex: 'h2' } },
      ],
    } as any;
    (service as any)._rpc.set(chain.id, rpc);

    await expect(service.apply(chain, [] as any)).rejects.toThrow('boom');
    expect(createSnapshotSpy).toHaveBeenCalledWith(chain, [['ok', 1]], 0);
  });

  it('throws when consume event is missing and store short-circuits when state unchanged', async () => {
    const stateRef = { hex: '0xstate' };
    const service = createService(
      {
        get: vi.fn(async (_store, key) => (key === 'state' ? stateRef : undefined)),
        setAll: vi.fn(),
      } as any,
      {
        getStateDump: vi.fn().mockResolvedValue([['s', 1]]),
      } as any,
      { address: '0xabc', sign: vi.fn(), anchor: vi.fn() } as any,
      {} as any
    );
    const consumer = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    const consumable = EventChain.create('0x2222222222222222222222222222222222222222', 84532);
    (service as any)._rpc.set(consumable.id, {
      execute: vi.fn().mockResolvedValue({ events: [], state: [['x', 1]] }),
      query: vi.fn().mockResolvedValue({ owner: 'owner-1', issuer: 'issuer-1' }),
    });
    (service as any)._rpc.set(consumer.id, {
      ingest: vi.fn(),
    });

    await expect(service.consume(consumer, consumable)).rejects.toThrow('No consume event emitted');

    await service.store({ id: 'same-state', state: stateRef, events: [] } as any, [] as any);
    expect((service as any).stateStore.setAll).not.toHaveBeenCalled();
  });

  it('registers public events once and skips duplicates', async () => {
    const stateStore = createStateStore();
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    await stateStore.createStore(`ownable:${chain.id}`);
    await stateStore.set(`ownable:${chain.id}`, 'state', chain.state.hex);
    const service = createService(
      stateStore as any,
      { getStateDump: vi.fn().mockResolvedValue([['s', 1]]) } as any,
      {
        address: '0xabc',
        sign: vi.fn(async (signedEvent: Event) => {
          signedEvent.timestamp ??= 1;
          signedEvent.signerAddress ??= '0xabc';
          signedEvent.signature = Binary.fromHex(`0x${'11'.repeat(65)}`);
        }),
        anchor: vi.fn(),
      } as any,
      {} as any
    );
    const register = vi.fn().mockResolvedValue({ state: [['next', 1]] });
    (service as any)._rpc.set(chain.id, { register });

    const event = {
      source: '0xsource',
      eventType: 'consume',
      data: `0x${'11'.repeat(4)}`,
      blockNumber: 1,
      transactionHash: `0x${'22'.repeat(32)}`,
      transactionIndex: 0,
      logIndex: 7,
    };

    const firstReplay = await service.registerPublicEvent(chain, event);
    const duplicateReplay = await service.registerPublicEvent(chain, event);

    expect(register).toHaveBeenCalledTimes(1);
    expect(firstReplay.appliedReplayKeys).toEqual([publicEventReplayKey(event)]);
    expect(duplicateReplay.duplicateReplayKeys).toEqual([publicEventReplayKey(event)]);
    expect(
      await stateStore.get(`ownable:${chain.id}.public-event-replays`, publicEventReplayKey(event))
    ).toEqual({
      replayKey: publicEventReplayKey(event),
      event,
      status: 'confirmed',
      sources: ['stream'],
      localApplicationState: 'applied',
      insertionAnchor: { privateEventCount: 0, privateEventHash: chain.latestHash.hex, ordinal: 0 },
    });
  });

  it('strips receipt-only fields before replaying direct public events', async () => {
    const stateStore = createStateStore();
    const chain = {
      id: `0x${'3'.repeat(98)}`,
      state: { hex: '0xstate' },
      latestHash: { hex: `0x${'1'.repeat(64)}` },
      toJSON: vi.fn().mockReturnValue({ id: `0x${'3'.repeat(98)}`, events: [] }),
      add: vi.fn(),
      events: [],
    } as any;
    await stateStore.createStore(`ownable:${chain.id}`);
    await stateStore.set(`ownable:${chain.id}`, 'state', chain.state.hex);
    const service = createService(
      stateStore as any,
      { getStateDump: vi.fn().mockResolvedValue([['s', 1]]) } as any,
      { address: '0xabc', sign: vi.fn(), anchor: vi.fn() } as any,
      {} as any
    );
    const register = vi.fn().mockResolvedValue({ state: [['next', 1]] });
    (service as any)._rpc.set(chain.id, { register });

    await service.registerPublicEvent(chain, {
      subjectId: Binary.fromHex(chain.id).hash().hex,
      source: '0xsource',
      eventType: 'consume',
      data: `0x${'11'.repeat(4)}`,
      blockNumber: 1,
      transactionHash: `0x${'22'.repeat(32)}`,
      transactionIndex: 0,
      logIndex: 7,
      timestamp: 123,
    });

    expect(register).toHaveBeenCalledWith(
      {
        source: '0xsource',
        eventType: 'consume',
        data: Binary.fromHex(`0x${'11'.repeat(4)}`),
        blockNumber: 1,
        transactionHash: Binary.fromHex(`0x${'22'.repeat(32)}`),
        transactionIndex: 0,
        logIndex: 7,
      },
      { sender: '0xabc', funds: [] },
      [['s', 1]]
    );
  });

  it('replays indexed public events with deterministic dedupe order', async () => {
    const service = createService({} as any, {} as any, { address: '0xabc' } as any, {} as any);
    const register = vi
      .fn()
      .mockResolvedValueOnce({ state: [['s1', 1]] })
      .mockResolvedValueOnce({ state: [['s2', 2]] });
    (service as any)._rpc.set('chain-replay', { register });
    const indexedEvents = [
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'11'.repeat(4)}`,
        blockNumber: 12,
        transactionHash: `0x${'bb'.repeat(32)}`,
        transactionIndex: 1,
        logIndex: 4,
      },
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'11'.repeat(4)}`,
        blockNumber: 10,
        transactionHash: `0x${'aa'.repeat(32)}`,
        transactionIndex: 2,
        logIndex: 8,
      },
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'11'.repeat(4)}`,
        blockNumber: 12,
        transactionHash: `0x${'bb'.repeat(32)}`,
        transactionIndex: 1,
        logIndex: 4,
      },
    ];

    const replay = await service.replayIndexedPublicEvents(
      'chain-replay',
      [] as any,
      indexedEvents as any
    );

    expect(register).toHaveBeenCalledTimes(2);
    expect(replay.appliedReplayKeys).toEqual([`0x${'aa'.repeat(32)}:8`, `0x${'bb'.repeat(32)}:4`]);
    expect(replay.duplicateReplayKeys).toEqual([`0x${'bb'.repeat(32)}:4`]);
    expect(replay.duplicatePublicEvents).toEqual([
      {
        replayKey: `0x${'bb'.repeat(32)}:4`,
        event: indexedEvents[2],
      },
    ]);
    expect(replay.stateDump).toEqual([['s2', 2]]);
  });

  it('preserves partial replay progress and records ignored public events without throwing', async () => {
    const service = createService({} as any, {} as any, { address: '0xabc' } as any, {} as any);
    const replayFailure = new Error('missing private event');
    const register = vi
      .fn()
      .mockResolvedValueOnce({ state: [['s1', 1]] })
      .mockRejectedValue(replayFailure);
    (service as any)._rpc.set('chain-replay-failure', { register });
    const indexedEvents = [
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'11'.repeat(4)}`,
        blockNumber: 10,
        transactionHash: `0x${'aa'.repeat(32)}`,
        transactionIndex: 2,
        logIndex: 8,
      },
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'22'.repeat(4)}`,
        blockNumber: 12,
        transactionHash: `0x${'bb'.repeat(32)}`,
        transactionIndex: 1,
        logIndex: 4,
      },
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'22'.repeat(4)}`,
        blockNumber: 12,
        transactionHash: `0x${'bb'.repeat(32)}`,
        transactionIndex: 1,
        logIndex: 4,
      },
    ];

    const attempt = await service.attemptReplayIndexedPublicEvents(
      'chain-replay-failure',
      [] as any,
      indexedEvents as any
    );

    expect(attempt.complete).toBe(false);
    expect(attempt.appliedReplayKeys).toEqual([`0x${'aa'.repeat(32)}:8`]);
    expect(attempt.duplicateReplayKeys).toEqual([`0x${'bb'.repeat(32)}:4`]);
    expect(attempt.stateDump).toEqual([['s1', 1]]);
    expect(attempt.ignoredPublicEvents).toEqual([
      {
        replayKey: `0x${'bb'.repeat(32)}:4`,
        event: indexedEvents[1],
        reason: 'register_failed',
        cause: replayFailure,
      },
    ]);

    const replay = await service.replayIndexedPublicEvents(
      'chain-replay-failure',
      [] as any,
      indexedEvents as any
    );
    expect(replay.complete).toBe(false);
    expect(register).toHaveBeenCalledTimes(4);
  });

  it('replays only public events inside the proven private prefix window', async () => {
    const service = createService({} as any, {} as any, { address: '0xabc' } as any, {} as any);
    const register = vi.fn().mockResolvedValue({ state: [['inside-window', 1]] });
    (service as any)._rpc.set('chain-replay-window', { register });
    const indexedEvents = [
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'11'.repeat(4)}`,
        blockNumber: 9,
        transactionHash: `0x${'aa'.repeat(32)}`,
        transactionIndex: 0,
        logIndex: 1,
        timestamp: 5,
      },
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'22'.repeat(4)}`,
        blockNumber: 10,
        transactionHash: `0x${'bb'.repeat(32)}`,
        transactionIndex: 0,
        logIndex: 2,
        timestamp: 15,
      },
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'33'.repeat(4)}`,
        blockNumber: 11,
        transactionHash: `0x${'cc'.repeat(32)}`,
        transactionIndex: 0,
        logIndex: 3,
        timestamp: 25,
      },
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'44'.repeat(4)}`,
        blockNumber: 12,
        transactionHash: `0x${'dd'.repeat(32)}`,
        transactionIndex: 0,
        logIndex: 4,
      },
    ];

    const replay = await service.attemptReplayIndexedPublicEvents(
      'chain-replay-window',
      [] as any,
      indexedEvents as any,
      {
        privateEvents: [
          { hash: '0xpriv-1', timestamp: 10 },
          { hash: '0xpriv-2', timestamp: 20 },
          { hash: '0xpriv-3', timestamp: 30 },
        ],
        privatePrefixLength: 1,
        anchorValidation: {
          verified: true,
          anchors: {
            '0xpriv-1': '0xtx-1',
            '0xpriv-2': '0xtx-2',
            '0xpriv-3': '0xtx-3',
          },
          map: {
            '0xpriv-1': '0x01',
            '0xpriv-2': '0x02',
            '0xpriv-3': '0x03',
          },
          details: {
            '0xpriv-1': {
              key: '0xpriv-1',
              expectedValue: '0x01',
              value: '0x01',
              transactionHash: '0xtx-1',
              timestamp: 10,
              verified: true,
              source: 'indexed',
            },
            '0xpriv-2': {
              key: '0xpriv-2',
              expectedValue: '0x02',
              value: '0x02',
              transactionHash: '0xtx-2',
              timestamp: 20,
              verified: true,
              source: 'indexed',
            },
            '0xpriv-3': {
              key: '0xpriv-3',
              expectedValue: '0x03',
              value: '0x03',
              transactionHash: '0xtx-3',
              timestamp: 30,
              verified: true,
              source: 'indexed',
            },
          },
        },
      }
    );

    expect(register).toHaveBeenCalledTimes(1);
    expect(replay.complete).toBe(false);
    expect(replay.appliedReplayKeys).toEqual([`0x${'bb'.repeat(32)}:2`]);
    expect(replay.ignoredPublicEvents).toEqual([
      {
        replayKey: `0x${'aa'.repeat(32)}:1`,
        event: indexedEvents[0],
        reason: 'missing_private_prefix',
        cause: {
          privatePrefixLength: 1,
          usedTimestampFallback: false,
        },
      },
      {
        replayKey: `0x${'cc'.repeat(32)}:3`,
        event: indexedEvents[2],
        reason: 'missing_private_prefix',
        cause: {
          privatePrefixLength: 1,
          usedTimestampFallback: false,
        },
      },
      {
        replayKey: `0x${'dd'.repeat(32)}:4`,
        event: indexedEvents[3],
        reason: 'missing_public_timestamp',
        cause: {
          privatePrefixLength: 1,
          usedTimestampFallback: false,
        },
      },
    ]);
  });

  it('falls back to private event timestamps only in development mode', async () => {
    const service = createService({} as any, {} as any, { address: '0xabc' } as any, {} as any);
    const register = vi.fn().mockResolvedValue({ state: [['dev-window', 1]] });
    (service as any)._rpc.set('chain-replay-development', { register });
    const indexedEvents = [
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'11'.repeat(4)}`,
        blockNumber: 10,
        transactionHash: `0x${'aa'.repeat(32)}`,
        transactionIndex: 0,
        logIndex: 1,
        timestamp: 15,
      },
    ];
    const options = {
      privateEvents: [
        { hash: '0xpriv-1', timestamp: 10 },
        { hash: '0xpriv-2', timestamp: 20 },
      ],
      privatePrefixLength: 1,
      anchorValidation: {
        verified: false,
        anchors: {
          '0xpriv-1': undefined,
          '0xpriv-2': undefined,
        },
        map: {
          '0xpriv-1': '0x01',
          '0xpriv-2': '0x02',
        },
        details: {
          '0xpriv-1': {
            key: '0xpriv-1',
            expectedValue: '0x01',
            value: '0x01',
            verified: true,
            source: 'indexed',
          },
          '0xpriv-2': {
            key: '0xpriv-2',
            expectedValue: '0x02',
            value: '0x02',
            verified: true,
            source: 'indexed',
          },
        },
      },
    } as const;

    const productionReplay = await service.attemptReplayIndexedPublicEvents(
      'chain-replay-development',
      [] as any,
      indexedEvents as any,
      options
    );
    const developmentReplay = await service.attemptReplayIndexedPublicEvents(
      'chain-replay-development',
      [] as any,
      indexedEvents as any,
      {
        ...options,
        mode: 'development',
      }
    );

    expect(productionReplay.appliedReplayKeys).toEqual([]);
    expect(productionReplay.ignoredPublicEvents).toEqual([
      {
        replayKey: `0x${'aa'.repeat(32)}:1`,
        event: indexedEvents[0],
        reason: 'missing_private_prefix',
        cause: {
          privatePrefixLength: 1,
          mode: 'production',
        },
      },
    ]);
    expect(developmentReplay.appliedReplayKeys).toEqual([`0x${'aa'.repeat(32)}:1`]);
    expect(developmentReplay.ignoredPublicEvents).toEqual([]);
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('inserts emitted public events as pending until indexed confirmation arrives', async () => {
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    const expectedSubjectId = Binary.fromHex(chain.id).hash().hex;
    const stateStore = createStateStore();
    await stateStore.createStore(`ownable:${chain.id}`);
    const chainJson = chain.toJSON();
    await stateStore.setAll({
      [`ownable:${chain.id}`]: { chain: chainJson, state: chain.state.hex },
      [`ownable:${chain.id}.state`]: { stateDump: encodeStateDump([]) },
    });
    const eqty = {
      address: '0xabc',
      sign: vi.fn(),
      emitPublicEvent: vi.fn().mockResolvedValue({
        subjectId: expectedSubjectId,
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'33'.repeat(4)}`,
        blockNumber: 5,
        transactionHash: `0x${'44'.repeat(32)}`,
        transactionIndex: 2,
        logIndex: 9,
        timestamp: 12,
      }),
    };
    const eventChains = new EventChainService(
      stateStore as any,
      eqty as any,
      new AnchorValidationService()
    );
    const service = createService(stateStore as any, eventChains as any, eqty as any, {} as any);
    const encodePublicEvent = vi.fn().mockResolvedValue(Uint8Array.from([1, 2, 3]));
    const register = vi.fn().mockResolvedValue({ state: [['locally-applied', 1]] });
    (service as any)._rpc.set(chain.id, { encodePublicEvent, register });
    const replay = await service.emitPublicEvent(chain, 'consume', { amount: 1 });

    expect(encodePublicEvent).toHaveBeenCalledWith('consume', expect.any(Uint8Array));
    expect(eqty.emitPublicEvent).toHaveBeenCalledWith(
      expectedSubjectId,
      'consume',
      Uint8Array.from([1, 2, 3])
    );
    expect(eqty.emitPublicEvent).not.toHaveBeenCalledWith(
      chain.id,
      'consume',
      Uint8Array.from([1, 2, 3])
    );
    expect(eqty.emitPublicEvent).not.toHaveBeenCalledWith(
      new Binary(chain.id).hash().hex,
      'consume',
      Uint8Array.from([1, 2, 3])
    );
    expect(register).toHaveBeenCalledTimes(1);
    expect(replay.stateDump).toEqual([['locally-applied', 1]]);
    expect(await eventChains.getStateDump(chain.id, chain.state.hex)).toEqual(replay.stateDump);
    expect(eqty.sign).not.toHaveBeenCalled();
    expect(chain.toJSON()).toEqual(chainJson);
    expect(await stateStore.get(`ownable:${chain.id}`, 'chain')).toEqual(chainJson);
    expect(replay.appliedReplayKeys).toEqual([`0x${'44'.repeat(32)}:9`]);
    expect(replay.pendingPublicEvents).toMatchObject([
      {
        replayKey: `0x${'44'.repeat(32)}:9`,
        status: 'pending',
        sources: ['local'],
        localApplicationState: 'applied',
        insertionAnchor: { privateEventCount: 0, ordinal: 0 },
      },
    ]);
    expect(await service.listTrackedPublicEvents(chain.id)).toEqual(replay.pendingPublicEvents);
  });

  it('persists a provisional pending public event while the emit receipt is still in flight', async () => {
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    const expectedSubjectId = Binary.fromHex(chain.id).hash().hex;
    const stateStore = createStateStore();
    await stateStore.createStore(`ownable:${chain.id}`);
    await stateStore.set(`ownable:${chain.id}`, 'state', chain.state.hex);

    let resolveReceipt!: (value: any) => void;
    const receiptPromise = new Promise((resolve) => {
      resolveReceipt = resolve;
    });

    const eqty = {
      address: '0xabc',
      sign: vi.fn(async (event: any) => {
        event.timestamp ??= 1;
        event.signerAddress ??= '0xabc';
        event.signature = Binary.fromHex(`0x${'11'.repeat(65)}`);
      }),
      emitPublicEvent: vi.fn().mockReturnValue(receiptPromise),
    };
    const eventChains = {
      getStateDump: vi.fn().mockResolvedValue([]),
    };
    const service = createService(stateStore as any, eventChains as any, eqty as any, {} as any);
    const encodePublicEvent = vi.fn().mockResolvedValue(Uint8Array.from([1, 2, 3]));
    const register = vi.fn().mockResolvedValue({ state: [['locally-applied', 1]] });
    (service as any)._rpc.set(chain.id, { encodePublicEvent, register });

    const replayPromise = service.emitPublicEvent(chain, 'consume', { amount: 1 });

    await vi.waitFor(async () => {
      const records = await service.listTrackedPublicEvents(chain.id);
      expect(records).toEqual([]);
    });

    resolveReceipt({
      subjectId: expectedSubjectId,
      source: '0xsource',
      eventType: 'consume',
      data: `0x${'33'.repeat(4)}`,
      blockNumber: 5,
      transactionHash: `0x${'44'.repeat(32)}`,
      transactionIndex: 2,
      logIndex: 9,
      timestamp: 12,
    });

    const replay = await replayPromise;

    expect(replay.pendingPublicEvents).toMatchObject([
      {
        replayKey: `0x${'44'.repeat(32)}:9`,
        status: 'pending',
        localApplicationState: 'applied',
      },
    ]);
    expect(await service.listTrackedPublicEvents(chain.id)).toEqual(replay.pendingPublicEvents);
  });

  it('silently ignores emitted public events with a mismatched receipt subject', async () => {
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    const expectedSubjectId = Binary.fromHex(chain.id).hash().hex;
    const stateStore = createStateStore();
    await stateStore.createStore(`ownable:${chain.id}`);
    await stateStore.set(`ownable:${chain.id}`, 'state', chain.state.hex);
    const eqty = {
      address: '0xabc',
      sign: vi.fn(),
      emitPublicEvent: vi.fn().mockResolvedValue({
        subjectId: `0x${'f'.repeat(64)}`,
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'33'.repeat(4)}`,
        blockNumber: 5,
        transactionHash: `0x${'44'.repeat(32)}`,
        transactionIndex: 2,
        logIndex: 9,
        timestamp: 12,
      }),
    };
    const eventChains = {
      getStateDump: vi.fn().mockResolvedValue([['s', 1]]),
    };
    const service = createService(stateStore as any, eventChains as any, eqty as any, {} as any);
    const encodePublicEvent = vi.fn().mockResolvedValue(Uint8Array.from([1, 2, 3]));
    (service as any)._rpc.set(chain.id, { encodePublicEvent });
    const registerSpy = vi.spyOn(service, 'registerPublicEvent');

    const replay = await service.emitPublicEvent(chain, 'consume', { amount: 1 });

    expect(replay.complete).toBe(false);
    expect(replay.appliedReplayKeys).toEqual([]);
    expect(replay.ignoredPublicEvents).toEqual([
      {
        replayKey: '0x4444444444444444444444444444444444444444444444444444444444444444:9',
        event: {
          source: '0xsource',
          eventType: 'consume',
          data: `0x${'33'.repeat(4)}`,
          blockNumber: 5,
          transactionHash: `0x${'44'.repeat(32)}`,
          transactionIndex: 2,
          logIndex: 9,
        },
        reason: 'invalid_subject_id',
        cause: {
          expectedSubjectId,
          receivedSubjectId: `0x${'f'.repeat(64)}`,
        },
      },
    ]);
    expect(registerSpy).not.toHaveBeenCalled();
  });

  it('removes the private provisional record when the wallet rejects', async () => {
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    const stateStore = createStateStore();
    await stateStore.createStore(`ownable:${chain.id}`);
    await stateStore.set(`ownable:${chain.id}`, 'state', chain.state.hex);
    const walletError = new Error('wallet rejected');
    const eqty = {
      address: '0xabc',
      sign: vi.fn(),
      emitPublicEvent: vi.fn().mockRejectedValue(walletError),
    };
    const service = createService(
      stateStore as any,
      { getStateDump: vi.fn().mockResolvedValue([]) } as any,
      eqty as any,
      {} as any
    );
    const register = vi.fn();
    (service as any)._rpc.set(chain.id, {
      encodePublicEvent: vi.fn().mockResolvedValue(Uint8Array.from([1])),
      register,
    });
    const store = vi.spyOn(service, 'store');

    await expect(service.emitPublicEvent(chain, 'consume', { amount: 1 })).rejects.toThrow(
      walletError
    );

    expect(await service.listTrackedPublicEvents(chain.id)).toEqual([]);
    expect(register).not.toHaveBeenCalled();
    expect(eqty.sign).not.toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
    expect(chain.events).toHaveLength(0);
  });

  it('keeps a failed local application pending and repairs it on matching Hub delivery', async () => {
    const stateStore = createStateStore();
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    await stateStore.createStore(`ownable:${chain.id}`);
    await stateStore.set(`ownable:${chain.id}`, 'state', chain.state.hex);
    const event = {
      source: '0xsource',
      eventType: 'consume',
      data: `0x${'33'.repeat(4)}`,
      blockNumber: 5,
      transactionHash: `0x${'44'.repeat(32)}`,
      transactionIndex: 2,
      logIndex: 9,
    };
    const eqty = {
      address: '0xabc',
      sign: vi.fn(async (signedEvent: Event) => {
        signedEvent.timestamp ??= 1;
        signedEvent.signerAddress ??= '0xabc';
        signedEvent.signature = Binary.fromHex(`0x${'11'.repeat(65)}`);
      }),
      emitPublicEvent: vi.fn().mockResolvedValue({
        subjectId: Binary.fromHex(chain.id).hash().hex,
        ...event,
      }),
    };
    const service = createService(
      stateStore as any,
      { getStateDump: vi.fn().mockResolvedValue([]) } as any,
      eqty as any,
      {} as any
    );
    const register = vi
      .fn()
      .mockRejectedValueOnce(new Error('runtime unavailable'))
      .mockResolvedValueOnce({ state: [['repaired', 1]] });
    (service as any)._rpc.set(chain.id, {
      encodePublicEvent: vi.fn().mockResolvedValue(Uint8Array.from([1, 2, 3])),
      register,
    });

    const failed = await service.emitPublicEvent(chain, 'consume', { amount: 1 });

    expect(failed).toMatchObject({
      complete: false,
      stateDump: [],
      pendingPublicEvents: [
        {
          replayKey: publicEventReplayKey(event),
          localApplicationState: 'failed',
          localDisplayError: 'runtime unavailable',
          insertionAnchor: { privateEventCount: 0, ordinal: 0 },
        },
      ],
    });
    expect(chain.events).toHaveLength(0);
    expect(eqty.sign).not.toHaveBeenCalled();

    const repaired = await service.applyIndexedPublicEventSnapshot(chain, [event]);

    expect(register).toHaveBeenCalledTimes(2);
    expect(eqty.sign).not.toHaveBeenCalled();
    expect(chain.events).toHaveLength(0);
    expect(repaired).toMatchObject({
      stateDump: [['repaired', 1]],
      appliedReplayKeys: [publicEventReplayKey(event)],
      confirmedPendingPublicEvents: [
        {
          replayKey: publicEventReplayKey(event),
          status: 'confirmed',
          localApplicationState: 'applied',
          insertionAnchor: { privateEventCount: 0, ordinal: 0 },
        },
      ],
    });
    expect(await service.listTrackedPublicEvents(chain.id)).toMatchObject([
      {
        replayKey: publicEventReplayKey(event),
        status: 'confirmed',
        localApplicationState: 'applied',
        insertionAnchor: { privateEventCount: 0, ordinal: 0 },
      },
    ]);
    expect((await service.listTrackedPublicEvents(chain.id))[0]).not.toHaveProperty(
      'localDisplayError'
    );
  });

  it('retains a failed event anchor when a later private event precedes Hub repair', async () => {
    const stateStore = createStateStore();
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    await stateStore.createStore(`ownable:${chain.id}`);
    await stateStore.set(`ownable:${chain.id}`, 'state', chain.state.hex);
    const event = {
      source: '0xsource',
      eventType: 'consume',
      data: `0x${'33'.repeat(4)}`,
      blockNumber: 5,
      transactionHash: `0x${'66'.repeat(32)}`,
      transactionIndex: 2,
      logIndex: 9,
    };
    const eqty = {
      address: '0xabc',
      sign: vi.fn(async (signedEvent: Event) => {
        signedEvent.timestamp ??= 1;
        signedEvent.signerAddress ??= '0xabc';
        signedEvent.signature = Binary.fromHex(`0x${'11'.repeat(65)}`);
      }),
      emitPublicEvent: vi
        .fn()
        .mockResolvedValue({ subjectId: Binary.fromHex(chain.id).hash().hex, ...event }),
    };
    const service = createService(
      stateStore as any,
      { getStateDump: vi.fn().mockResolvedValue([]) } as any,
      eqty as any,
      {} as any
    );
    const register = vi
      .fn()
      .mockRejectedValueOnce(new Error('temporary'))
      .mockResolvedValueOnce({ state: [['repaired', 1]] });
    (service as any)._rpc.set(chain.id, {
      encodePublicEvent: vi.fn().mockResolvedValue(Uint8Array.from([1])),
      register,
    });

    await service.emitPublicEvent(chain, 'consume', { amount: 1 });
    const privateEvent = new Event({ '@context': 'execute_msg.json', update: {} }).addTo(chain);
    await eqty.sign(privateEvent);
    const repaired = await service.applyIndexedPublicEventSnapshot(chain, [event]);

    expect(chain.events).toEqual([privateEvent]);
    expect(repaired.confirmedPendingPublicEvents[0]).toMatchObject({
      insertionAnchor: { privateEventCount: 0, ordinal: 0 },
    });
    expect(register).toHaveBeenCalledTimes(2);
  });

  it('assigns stable distinct ordinals to failed receipts at the same chain anchor', async () => {
    const stateStore = createStateStore();
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    await stateStore.createStore(`ownable:${chain.id}`);
    await stateStore.set(`ownable:${chain.id}`, 'state', chain.state.hex);
    const first = {
      source: '0xsource',
      eventType: 'consume',
      data: '0x01',
      blockNumber: 5,
      transactionHash: `0x${'77'.repeat(32)}`,
      transactionIndex: 2,
      logIndex: 1,
    };
    const second = { ...first, data: '0x02', transactionHash: `0x${'88'.repeat(32)}`, logIndex: 2 };
    const service = createService(
      stateStore as any,
      { getStateDump: vi.fn().mockResolvedValue([]) } as any,
      {
        address: '0xabc',
        sign: vi.fn(),
        emitPublicEvent: vi
          .fn()
          .mockResolvedValueOnce({ subjectId: Binary.fromHex(chain.id).hash().hex, ...first })
          .mockResolvedValueOnce({ subjectId: Binary.fromHex(chain.id).hash().hex, ...second }),
      } as any,
      {} as any
    );
    (service as any)._rpc.set(chain.id, {
      encodePublicEvent: vi.fn().mockResolvedValue(Uint8Array.from([1])),
      register: vi.fn().mockRejectedValue(new Error('temporary')),
    });

    await service.emitPublicEvent(chain, 'consume', { amount: 1 });
    await service.emitPublicEvent(chain, 'consume', { amount: 2 });

    expect(await service.listTrackedPublicEvents(chain.id)).toMatchObject([
      {
        replayKey: publicEventReplayKey(first),
        insertionAnchor: { privateEventCount: 0, ordinal: 0 },
        localApplicationState: 'failed',
      },
      {
        replayKey: publicEventReplayKey(second),
        insertionAnchor: { privateEventCount: 0, ordinal: 1 },
        localApplicationState: 'failed',
      },
    ]);
  });

  it.each(['prewrite', 'partial', 'postwrite'] as const)(
    'recovers from a %s state write error without applying the event twice',
    async (mode) => {
      const stateStore = createStateStore();
      const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
      await stateStore.createStore(`ownable:${chain.id}`);
      await stateStore.setAll({
        [`ownable:${chain.id}`]: { state: chain.state.hex },
        [`ownable:${chain.id}.state`]: { stateDump: encodeStateDump([]) },
      });
      const event = {
        source: '0xsource',
        eventType: 'consume',
        data: '0x01',
        blockNumber: 8,
        transactionHash: `0x${(mode === 'prewrite' ? 'bc' : 'cd').repeat(32)}`,
        transactionIndex: 0,
        logIndex: 1,
      };
      const eqty = {
        address: '0xabc',
        sign: vi.fn(async (signedEvent: Event) => {
          signedEvent.timestamp = 1;
          signedEvent.signerAddress = '0xabc';
          signedEvent.signature = Binary.fromHex(`0x${'11'.repeat(65)}`);
        }),
        emitPublicEvent: vi
          .fn()
          .mockResolvedValue({ subjectId: Binary.fromHex(chain.id).hash().hex, ...event }),
      };
      const service = createService(
        stateStore as any,
        new EventChainService(stateStore as any, eqty as any, new AnchorValidationService()),
        eqty as any,
        {} as any
      );
      const register = vi.fn().mockResolvedValue({ state: [['applied', 1]] });
      (service as any)._rpc.set(chain.id, {
        encodePublicEvent: vi.fn().mockResolvedValue(Uint8Array.from([1])),
        register,
      });
      const write = stateStore.setAll.getMockImplementation()!;
      stateStore.setAll.mockImplementationOnce(async (data) => {
        if (mode === 'partial') {
          const stateStoreId = `ownable:${chain.id}.state`;
          await write({ [stateStoreId]: data[stateStoreId]! });
        }
        if (mode === 'postwrite') await write(data);
        throw new Error(`${mode} state persistence error`);
      });

      const local = await service.emitPublicEvent(chain, 'consume', { amount: 1 });
      const confirmation = await service.applyIndexedPublicEventSnapshot(chain, [event]);

      expect(chain.events).toHaveLength(0);
      expect(eqty.sign).not.toHaveBeenCalled();
      expect(confirmation.stateDump).toEqual([['applied', 1]]);
      if (mode !== 'postwrite') {
        expect(local.stateDump).toEqual([]);
        expect(local.pendingPublicEvents[0]).toMatchObject({ localApplicationState: 'failed' });
        expect(confirmation.appliedReplayKeys).toEqual([publicEventReplayKey(event)]);
        expect(register).toHaveBeenCalledTimes(2);
      } else {
        expect(local.stateDump).toEqual([['applied', 1]]);
        expect(local.pendingPublicEvents[0]).toMatchObject({ localApplicationState: 'applied' });
        expect(confirmation.appliedReplayKeys).toEqual([]);
        expect(register).toHaveBeenCalledTimes(1);
      }
    }
  );

  it('orders same-transaction tracked events by block, transaction, then log index', async () => {
    const stateStore = createStateStore();
    const chainId = 'ordering-chain';
    const storeId = `ownable:${chainId}.public-event-replays`;
    await stateStore.createStore(storeId);
    const earlier = {
      source: '0xsource',
      eventType: 'consume',
      data: '0x01',
      blockNumber: 7,
      transactionHash: `0x${'99'.repeat(32)}`,
      transactionIndex: 3,
      logIndex: 1,
    };
    const later = { ...earlier, data: '0x02', logIndex: 2 };
    await stateStore.set(storeId, publicEventReplayKey(later), {
      replayKey: publicEventReplayKey(later),
      event: later,
      status: 'confirmed',
      sources: ['snapshot'],
      localApplicationState: 'applied',
    });
    await stateStore.set(storeId, publicEventReplayKey(earlier), {
      replayKey: publicEventReplayKey(earlier),
      event: earlier,
      status: 'confirmed',
      sources: ['snapshot'],
      localApplicationState: 'applied',
    });
    const service = createService(stateStore as any, {} as any, {} as any, {} as any);

    expect(
      (await service.listTrackedPublicEvents(chainId)).map((record) => record.replayKey)
    ).toEqual([publicEventReplayKey(earlier), publicEventReplayKey(later)]);
  });

  it('recognizes a previously signed register event without applying it again', async () => {
    const owner = '0x1111111111111111111111111111111111111111';
    const chain = EventChain.create(owner, 84532);
    const event = {
      source: owner,
      eventType: 'stack',
      data: '0x01',
      blockNumber: 8,
      transactionHash: `0x${'ab'.repeat(32)}`,
      transactionIndex: 0,
      logIndex: 0,
    };
    const legacy = new Event({ '@context': 'register_msg.json', ...event }).addTo(chain);
    await legacy.signWith({
      getAddress: async () => owner,
      signTypedData: async () => `0x${'ab'.repeat(65)}`,
    });
    const chainJson = chain.toJSON();
    const storeId = `ownable:${chain.id}`;
    const stateStore = createStateStore();
    await stateStore.setAll({
      [storeId]: { chain: chainJson, state: chain.state.hex },
      [`${storeId}.state`]: new Map([[[1], [1]]]),
    });
    const eqty = { address: owner, sign: vi.fn() };
    const eventChains = new EventChainService(
      stateStore as any,
      eqty as any,
      new AnchorValidationService()
    );
    const service = createService(stateStore, eventChains, eqty, {});
    const register = vi.fn();
    (service as any)._rpc.set(chain.id, { register });

    const replay = await service.applyIndexedPublicEventSnapshot(chain, [event]);

    expect(replay.stateDump).toEqual([['1', [1]]]);
    expect(replay.appliedReplayKeys).toEqual([]);
    expect(await service.listTrackedPublicEvents(chain.id)).toMatchObject([
      { status: 'confirmed', registerEventHash: legacy.hash.hex },
    ]);
    expect(register).not.toHaveBeenCalled();
    expect(eqty.sign).not.toHaveBeenCalled();
    expect(chain.toJSON()).toEqual(chainJson);
    expect(await stateStore.get(storeId, 'chain')).toEqual(chainJson);
  });

  it('replays a legacy pending record without local application state', async () => {
    const stateStore = createStateStore();
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    const storeId = `ownable:${chain.id}.public-event-replays`;
    await stateStore.createStore(`ownable:${chain.id}`, storeId);
    await stateStore.set(`ownable:${chain.id}`, 'state', chain.state.hex);
    const event = {
      source: '0xsource',
      eventType: 'consume',
      data: '0x01',
      blockNumber: 7,
      transactionHash: `0x${'aa'.repeat(32)}`,
      transactionIndex: 3,
      logIndex: 1,
    };
    await stateStore.set(storeId, publicEventReplayKey(event), {
      replayKey: publicEventReplayKey(event),
      event,
      status: 'pending',
      sources: ['local'],
    });
    const eqty = {
      address: '0xabc',
      sign: vi.fn(async (signedEvent: Event) => {
        signedEvent.timestamp = 1;
        signedEvent.signerAddress = '0xabc';
        signedEvent.signature = Binary.fromHex(`0x${'11'.repeat(65)}`);
      }),
    };
    const service = createService(
      stateStore as any,
      { getStateDump: vi.fn().mockResolvedValue([]) } as any,
      eqty as any,
      {} as any
    );
    const register = vi.fn().mockResolvedValue({ state: [['replayed', 1]] });
    (service as any)._rpc.set(chain.id, { register });

    const replayed = await service.applyIndexedPublicEventSnapshot(chain, [event]);

    expect(register).toHaveBeenCalledTimes(1);
    expect(eqty.sign).not.toHaveBeenCalled();
    expect(chain.events).toHaveLength(0);
    expect(replayed).toMatchObject({ appliedReplayKeys: [publicEventReplayKey(event)] });
    expect(await service.listTrackedPublicEvents(chain.id)).toMatchObject([
      {
        replayKey: publicEventReplayKey(event),
        status: 'confirmed',
        localApplicationState: 'applied',
      },
    ]);
  });

  it('confirms a pending local public event by replay identity instead of transaction hash alone', async () => {
    const stateStore = createStateStore();
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    await stateStore.createStore(`ownable:${chain.id}`);
    await stateStore.set(`ownable:${chain.id}`, 'state', chain.state.hex);
    const eqty = {
      address: '0xabc',
      sign: vi.fn(async (event: any) => {
        event.timestamp ??= Date.now();
        event.signerAddress ??= '0xabc';
        event.signature = Binary.fromHex(`0x${'11'.repeat(65)}`);
      }),
      emitPublicEvent: vi.fn().mockResolvedValue({
        subjectId: Binary.fromHex(chain.id).hash().hex,
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'33'.repeat(4)}`,
        blockNumber: 5,
        transactionHash: `0x${'44'.repeat(32)}`,
        transactionIndex: 2,
        logIndex: 9,
      }),
      anchor: vi.fn(),
    };
    const eventChains = {
      getStateDump: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([['confirmed', 1]]),
    };
    const service = createService(stateStore as any, eventChains as any, eqty as any, {} as any);
    const encodePublicEvent = vi.fn().mockResolvedValue(Uint8Array.from([1, 2, 3]));
    const register = vi.fn().mockResolvedValue({ state: [['confirmed', 1]] });
    (service as any)._rpc.set(chain.id, { encodePublicEvent, register });

    const localReplay = await service.emitPublicEvent(chain, 'consume', { amount: 1 });
    expect(localReplay.pendingPublicEvents[0]).not.toHaveProperty('registerEventHash');

    const confirmation = await service.applyIndexedPublicEventSnapshot(chain, [
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'77'.repeat(4)}`,
        blockNumber: 5,
        transactionHash: `0x${'44'.repeat(32)}`,
        transactionIndex: 2,
        logIndex: 8,
      },
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'33'.repeat(4)}`,
        blockNumber: 5,
        transactionHash: `0x${'44'.repeat(32)}`,
        transactionIndex: 2,
        logIndex: 9,
      },
      {
        source: '0xsource',
        eventType: 'consume',
        data: `0x${'33'.repeat(4)}`,
        blockNumber: 5,
        transactionHash: `0x${'44'.repeat(32)}`,
        transactionIndex: 2,
        logIndex: 9,
      },
    ]);

    expect(register).toHaveBeenCalledTimes(2);
    expect(confirmation.appliedReplayKeys).toEqual([`0x${'44'.repeat(32)}:8`]);
    expect(confirmation.duplicateReplayKeys).toEqual([`0x${'44'.repeat(32)}:9`]);
    expect(confirmation.confirmedPendingPublicEvents).toMatchObject([
      {
        replayKey: `0x${'44'.repeat(32)}:9`,
        event: {
          source: '0xsource',
          eventType: 'consume',
          data: `0x${'33'.repeat(4)}`,
          blockNumber: 5,
          transactionHash: `0x${'44'.repeat(32)}`,
          transactionIndex: 2,
          logIndex: 9,
        },
        status: 'confirmed',
        sources: ['local', 'snapshot'],
        localApplicationState: 'applied',
      },
    ]);
    expect(await service.listTrackedPublicEvents(chain.id)).toMatchObject([
      {
        replayKey: `0x${'44'.repeat(32)}:8`,
        event: {
          source: '0xsource',
          eventType: 'consume',
          data: `0x${'77'.repeat(4)}`,
          blockNumber: 5,
          transactionHash: `0x${'44'.repeat(32)}`,
          transactionIndex: 2,
          logIndex: 8,
        },
        status: 'confirmed',
        sources: ['snapshot'],
        localApplicationState: 'applied',
      },
      {
        replayKey: `0x${'44'.repeat(32)}:9`,
        event: {
          source: '0xsource',
          eventType: 'consume',
          data: `0x${'33'.repeat(4)}`,
          blockNumber: 5,
          transactionHash: `0x${'44'.repeat(32)}`,
          transactionIndex: 2,
          logIndex: 9,
        },
        status: 'confirmed',
        sources: ['local', 'snapshot'],
        localApplicationState: 'applied',
      },
    ]);
  });

  it('persists cumulative public state when the Hub and receipt race, with an intact private chain', async () => {
    const owner = '0x1111111111111111111111111111111111111111';
    const chain = EventChain.create(owner, 84532);
    await new Event({ '@context': 'instantiate_msg.json' }).addTo(chain).signWith({
      getAddress: async () => owner,
      signTypedData: async () => `0x${'ab'.repeat(65)}`,
    });
    const chainJson = chain.toJSON();
    const storeId = `ownable:${chain.id}`;
    const stateStore = createStateStore();
    await stateStore.setAll({
      [storeId]: { chain: chainJson, state: chain.state.hex, latestHash: chain.latestHash.hex },
      [`${storeId}.state`]: new Map([
        [[1], [1]],
        [[2], [9]],
      ]),
    });

    const subjectId = Binary.fromHex(chain.id).hash().hex;
    const event = {
      source: owner,
      eventType: 'stack',
      data: '0x01',
      blockNumber: 8,
      transactionHash: `0x${'ab'.repeat(32)}`,
      transactionIndex: 0,
      logIndex: 0,
    };
    let resolveReceipt!: (receipt: typeof event & { subjectId: string }) => void;
    const receipt = new Promise((resolve: typeof resolveReceipt) => {
      resolveReceipt = resolve;
    });
    const eqty = {
      address: owner,
      sign: vi.fn(),
      anchor: vi.fn(),
      emitPublicEvent: vi.fn().mockReturnValue(receipt),
    };
    const eventChains = new EventChainService(
      stateStore as any,
      eqty as any,
      new AnchorValidationService()
    );
    const service = createService(stateStore, eventChains, eqty, {});
    const register = vi.fn(async (_event, _info, state) => ({
      state: [[Uint8Array.of(1), Uint8Array.of(state[0][1][0] + 1)]],
    }));
    (service as any)._rpc.set(chain.id, {
      encodePublicEvent: vi.fn().mockResolvedValue(Uint8Array.from([1])),
      register,
    });

    const emitted = service.emitPublicEvent(chain, 'stack', {});
    await vi.waitFor(() => expect(eqty.emitPublicEvent).toHaveBeenCalledOnce());
    const streamed = service.applyIndexedPublicEventStream(chain, [event]);
    resolveReceipt({ ...event, subjectId });
    const [streamResult, receiptResult] = await Promise.all([streamed, emitted]);
    expect(streamResult.stateDump).toEqual([[Uint8Array.of(1), Uint8Array.of(2)]]);
    expect(receiptResult.stateDump).toEqual(streamResult.stateDump);
    expect(register).toHaveBeenCalledTimes(1);

    const next = { ...event, logIndex: 1 };
    const snapshot = await service.applyIndexedPublicEventSnapshot(chain, [event, next]);
    expect(snapshot.appliedReplayKeys).toEqual([publicEventReplayKey(next)]);
    expect(snapshot.stateDump).toEqual([[Uint8Array.of(1), Uint8Array.of(3)]]);
    expect(await eventChains.getStateDump(chain.id, chain.state.hex)).toEqual(snapshot.stateDump);
    expect(register).toHaveBeenCalledTimes(2);
    expect(eqty.sign).not.toHaveBeenCalled();
    expect(eqty.anchor).not.toHaveBeenCalled();
    expect(chain.toJSON()).toEqual(chainJson);
    expect(await stateStore.get(storeId, 'chain')).toEqual(chainJson);
    expect(await stateStore.get(storeId, 'latestHash')).toBe(chain.latestHash.hex);

    const execute = vi.fn(async (_event, _info, state) => ({ state }));
    (service as any)._rpc.get(chain.id).execute = execute;
    eqty.sign.mockImplementationOnce((event: Event) =>
      event.signWith({
        getAddress: async () => owner,
        signTypedData: async () => `0x${'ab'.repeat(65)}`,
      })
    );
    const incoming = service.applyIndexedPublicEventStream(chain, [{ ...event, logIndex: 2 }]);
    const privateAction = service.execute(chain, { update: {} }, snapshot.stateDump);
    const [incomingResult, executedState] = await Promise.all([incoming, privateAction]);
    expect(incomingResult.stateDump).toEqual([[Uint8Array.of(1), Uint8Array.of(4)]]);
    expect(execute).toHaveBeenCalledWith(
      { update: {} },
      { sender: owner, funds: [] },
      executedState
    );
    expect(executedState).toEqual(incomingResult.stateDump);
    expect(await eventChains.getStateDump(chain.id, chain.state.hex)).toEqual(executedState);
    expect(chain.events.map((event) => event.parsedData['@context'])).toEqual([
      'instantiate_msg.json',
      'execute_msg.json',
    ]);
    expect(eqty.sign).toHaveBeenCalledOnce();
  });

  it('merges snapshot and stream deliveries idempotently across the same replay identity', async () => {
    const stateStore = createStateStore();
    const chain = EventChain.create('0x1111111111111111111111111111111111111111', 84532);
    await stateStore.createStore(`ownable:${chain.id}`);
    await stateStore.set(`ownable:${chain.id}`, 'state', chain.state.hex);
    const service = createService(
      stateStore as any,
      {
        getStateDump: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([['confirmed', 1]]),
      } as any,
      {
        address: '0xabc',
        sign: vi.fn(async (signedEvent: Event) => {
          signedEvent.timestamp ??= 1;
          signedEvent.signerAddress ??= '0xabc';
          signedEvent.signature = Binary.fromHex(`0x${'11'.repeat(65)}`);
        }),
        anchor: vi.fn(),
      } as any,
      {} as any
    );
    const register = vi.fn().mockResolvedValue({ state: [['confirmed', 1]] });
    (service as any)._rpc.set(chain.id, { register });
    const event = {
      source: '0xsource',
      eventType: 'consume',
      data: `0x${'11'.repeat(4)}`,
      blockNumber: 10,
      transactionHash: `0x${'aa'.repeat(32)}`,
      transactionIndex: 0,
      logIndex: 1,
    };

    const snapshotReplay = await service.applyIndexedPublicEventSnapshot(chain, [event]);
    const streamReplay = await service.applyIndexedPublicEventStream(chain, [event]);

    expect(snapshotReplay.appliedReplayKeys).toEqual([publicEventReplayKey(event)]);
    expect(streamReplay.appliedReplayKeys).toEqual([]);
    expect(streamReplay.duplicateReplayKeys).toEqual([publicEventReplayKey(event)]);
    expect(register).toHaveBeenCalledTimes(1);
    expect(await service.listTrackedPublicEvents(chain.id)).toMatchObject([
      {
        replayKey: publicEventReplayKey(event),
        event,
        status: 'confirmed',
        sources: ['snapshot', 'stream'],
        localApplicationState: 'applied',
      },
    ]);
  });
});
