import { expect, it, vi } from 'vitest';
import { Event, EventChain } from 'eqty-core';
import { privateKeyToAccount } from 'viem/accounts';
import { NftFlowService } from '../src/services/NftFlow.service.js';
import { nftTokenId } from '../src/types/Nft.js';

async function fixture() {
  const issuer = privateKeyToAccount(('0x' + '11'.repeat(32)) as `0x${string}`);
  const binding = { network: 'eip155:84532', address: '0x' + '22'.repeat(20) };
  const chain = EventChain.create(issuer.address, 84532);
  await new Event({ ownable_id: chain.id, nft: binding }).addTo(chain).signWith({
    getAddress: async () => issuer.address,
    signTypedData: async (domain, types, message) =>
      issuer.signTypedData({ domain, types, message, primaryType: 'Event' }),
  });
  const info = { issuer: issuer.address, nft: { ...binding, id: nftTokenId(chain.id) } };
  const events = [{ eventType: 'first' }, { eventType: 'second' }];
  const replay = { complete: true, stateDump: [] };
  const ownables = {
    rpc: () => ({ query: async () => info }),
    registerPublicEvents: vi.fn().mockResolvedValue(replay),
    create: vi.fn().mockResolvedValue({ chain }),
    init: vi.fn(),
    zip: vi.fn().mockResolvedValue({ generateAsync: async () => new Uint8Array() }),
  };
  const adapter = {
    account: issuer.address,
    verifyGenesis: vi.fn().mockResolvedValue(undefined),
    verifyCollection: vi.fn().mockResolvedValue({ deploymentBlock: '100' }),
    ownership: vi.fn().mockResolvedValue({ status: 'minted', holder: issuer.address }),
    execute: vi.fn().mockResolvedValue({ transactionHash: '0xtx', blockNumber: '1', events }),
    transfer: vi.fn().mockResolvedValue({ transactionHash: '0xtransfer', blockNumber: '2' }),
  };
  const abi = [{ type: 'function', name: 'adjust' }];
  const packages = { getAssetAsText: vi.fn().mockResolvedValue(JSON.stringify(abi)) };
  const action = {
    target: 'bound_nft', function: 'adjust(uint256)', arguments: [{ binding: 'nft.id' }],
  };
  const pkg = {
    cid: 'package-cid',
    contractActions: { version: 1, abi: 'nft-abi.json', mint: action, actions: { adjust: action } },
  };
  const store = {
    hasStore: vi.fn().mockResolvedValue(false),
    createStore: vi.fn(), get: vi.fn(), set: vi.fn(),
  };
  const service = new NftFlowService({
    ownables, adapter, packages, eventChains: { getStateDump: async () => [] },
    store, publish: async () => {},
  } as any);
  return { service, chain, binding, info, issuer, pkg, adapter, packages, ownables, events, replay, abi, action, store };
}

it('loads the packaged ABI and replays every event of a generic action together', async () => {
  const { service, chain, pkg, packages, adapter, ownables, info, action, abi, events, replay } = await fixture();
  const result = await service.action(chain, pkg as any, 'adjust', {});
  expect(packages.getAssetAsText).toHaveBeenCalledWith(pkg.cid, 'nft-abi.json');
  expect(adapter.execute).toHaveBeenCalledWith(info.nft, action, {}, abi, undefined);
  expect(ownables.registerPublicEvents).toHaveBeenCalledWith(chain, events);
  expect(result.replay).toBe(replay);
  await expect(service.action(chain, pkg as any, 'missing', {})).rejects.toThrow(/Unsupported/);
});

it('reads current ownership without repeating genesis or deployment verification', async () => {
  const { service, chain, adapter, info } = await fixture();
  await service.state(chain);
  expect(adapter.ownership).toHaveBeenCalledWith(info.nft);
  expect(adapter.verifyGenesis).not.toHaveBeenCalled();
  expect(adapter.verifyCollection).not.toHaveBeenCalled();
});

it('verifies deployment at import and preserves the verified binding', async () => {
  const { service, chain, adapter, info, store } = await fixture();
  await service.verifyImport(chain);
  expect(adapter.verifyGenesis).toHaveBeenCalledWith(chain);
  expect(adapter.verifyCollection).toHaveBeenCalledWith(info.nft, info.issuer);
  expect(store.set).toHaveBeenCalledWith('nft-verifications', chain.id, {
    network: info.nft.network, address: info.nft.address,
    issuer: info.issuer.toLowerCase(), genesisHash: chain.events[0]!.hash.hex,
    deploymentBlock: '100',
  });
  await service.state(chain);
  expect(adapter.verifyCollection).toHaveBeenCalledTimes(1);
});

it.each(['verifyGenesis', 'verifyCollection'] as const)('rejects import when %s fails', async (method) => {
  const { service, chain, adapter, store } = await fixture();
  adapter[method].mockRejectedValue(new Error('Invalid import'));
  await expect(service.verifyImport(chain)).rejects.toThrow('Invalid import');
  expect(store.set).not.toHaveBeenCalled();
});

it('verifies deployment during forging and preserves the verified binding', async () => {
  const { service, chain, binding, issuer, pkg, adapter, store } = await fixture();
  await service.forge(pkg as any, binding, issuer.address);
  expect(adapter.verifyCollection).toHaveBeenCalledOnce();
  expect(adapter.verifyCollection).toHaveBeenCalledWith(binding, issuer.address);
  expect(store.set).toHaveBeenCalledWith('nft-verifications', chain.id, expect.objectContaining({
    deploymentBlock: '100', genesisHash: chain.events[0]!.hash.hex,
  }));
});

it('rechecks ownership before each call and transfer after an earlier holder lookup', async () => {
  const { service, chain, pkg, adapter } = await fixture();
  await service.state(chain);
  adapter.ownership.mockResolvedValue({ status: 'minted', holder: '0x' + '33'.repeat(20) });
  await expect(service.action(chain, pkg as any, 'adjust', {})).rejects.toThrow('Only the NFT holder');
  await expect(service.transfer(chain, '0x' + '44'.repeat(20))).rejects.toThrow('Only the NFT holder');
  expect(adapter.ownership).toHaveBeenCalledTimes(3);
  expect(adapter.execute).not.toHaveBeenCalled();
  expect(adapter.transfer).not.toHaveBeenCalled();
  expect(adapter.verifyCollection).not.toHaveBeenCalled();
});

it('does not send a call or transfer when the ownership RPC fails', async () => {
  const { service, chain, pkg, adapter } = await fixture();
  adapter.ownership.mockRejectedValue(new Error('RPC unavailable'));
  await expect(service.action(chain, pkg as any, 'adjust', {})).rejects.toThrow('RPC unavailable');
  await expect(service.transfer(chain, '0x' + '44'.repeat(20))).rejects.toThrow('RPC unavailable');
  expect(adapter.execute).not.toHaveBeenCalled();
  expect(adapter.transfer).not.toHaveBeenCalled();
});
