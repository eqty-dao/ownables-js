import { describe, expect, it } from 'vitest';
import { Event, EventChain } from 'eqty-core';
import { createPublicClient, http, zeroAddress } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { NftService } from '../src/services/Nft.service.js';

describe('NFT genesis verification', () => {
  it('uses the chain ID embedded in the Ownable identity after an archive round trip', async () => {
    const issuer = mnemonicToAccount('test test test test test test test test test test test junk');
    const chain = EventChain.create(issuer.address, 84532);
    const binding = { network: 'eip155:84532', address: zeroAddress };
    await new Event({ ownable_id: chain.id, nft: binding }).addTo(chain).signWith({
      getAddress: async () => issuer.address,
      signTypedData: async (domain, types, message) =>
        issuer.signTypedData({
          domain,
          types,
          message,
          primaryType: 'Event',
        }),
    });
    const adapter = new NftService(
      createPublicClient({ transport: http('http://127.0.0.1:1') }),
      undefined,
      zeroAddress
    );
    await expect(adapter.verifyGenesis(EventChain.from(chain.toJSON()))).resolves.toBeUndefined();

    const unsigned = EventChain.from(chain.toJSON());
    const replacement = new Event({
      ownable_id: chain.id,
      nft: { ...binding, network: 'eip155:8453' },
    });
    unsigned.events[0]!.data = replacement.data;
    await expect(adapter.verifyGenesis(unsigned)).rejects.toThrow(/hash|signature/);
  });
});
