import { describe, expect, it, vi } from 'vitest';
import { Event, EventChain } from 'eqty-core';
import {
  createPublicClient,
  http,
  zeroAddress,
  parseAbi,
  encodeFunctionData,
  encodeEventTopics,
  encodeAbiParameters,
  toHex,
} from 'viem';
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

describe('package-declared contract calls', () => {
  const address = '0x1111111111111111111111111111111111111111';
  const caller = '0x2222222222222222222222222222222222222222';
  const anchor = '0x3333333333333333333333333333333333333333';
  const nft = { network: 'eip155:84532', address, id: '7' };
  const declaration = {
    target: 'bound_nft' as const,
    function: 'adjust(uint256,uint8)',
    arguments: [
      { binding: 'nft.id' as const },
      { input: 'level', type: 'uint8', minimum: 0, maximum: 10 },
    ],
  };
  const contractAbi = parseAbi([
    'function adjust(uint256,uint8) payable',
    'function priceFor(uint256,uint8) view returns (uint256)',
    'function inspect(uint256,uint8)',
    'function createAsset(address,uint256) payable',
    'function priceForCreation(address,uint256) view returns (uint256)',
    'function quoteCreateAsset(address,uint256) view returns (uint256)',
  ]);

  function fixture(logs: any[] = []) {
    const client = {
      getChainId: vi.fn().mockResolvedValue(84532),
      readContract: vi.fn().mockResolvedValue(10000000000000000n),
      simulateContract: vi.fn(async (request) => ({ request })),
      estimateContractGas: vi.fn().mockResolvedValue(50000n),
      getTransactionReceipt: vi.fn().mockResolvedValue({
        blockNumber: 100n,
        logs,
      }),
      waitForTransactionReceipt: vi.fn().mockResolvedValue({
        status: 'success',
        to: address,
        from: caller,
        transactionHash: '0x' + '44'.repeat(32),
        blockNumber: 100n,
        transactionIndex: 0,
        logs,
      }),
    };
    const wallet = {
      getAddresses: vi.fn().mockResolvedValue([caller]),
      getChainId: vi.fn().mockResolvedValue(84532),
      writeContract: vi.fn().mockResolvedValue('0x' + '44'.repeat(32)),
    };
    const adapter = new NftService(client as any, wallet as any, anchor, caller);
    return { client, wallet, adapter };
  }

  it('accepts a wallet-returned relayed receipt for an EIP-7702 account', async () => {
    const { client, adapter } = fixture();
    const receipt = await client.waitForTransactionReceipt();
    client.waitForTransactionReceipt.mockResolvedValue({ ...receipt, from: anchor, to: caller });
    Object.assign(client, {
      getCode: vi.fn().mockResolvedValue('0xef0100' + anchor.slice(2)),
    });
    await expect(adapter.execute(nft, declaration, { level: 4 }, contractAbi)).resolves.toMatchObject({
      transactionHash: receipt.transactionHash,
    });
    expect((client as any).getCode).toHaveBeenCalledWith({ address: caller, blockNumber: 100n });
  });

  it('rejects a relayed receipt for an undelegated account', async () => {
    const { client, adapter } = fixture();
    const receipt = await client.waitForTransactionReceipt();
    client.waitForTransactionReceipt.mockResolvedValue({ ...receipt, from: anchor, to: caller });
    Object.assign(client, { getCode: vi.fn().mockResolvedValue('0x') });
    await expect(adapter.execute(nft, declaration, { level: 4 }, contractAbi)).rejects.toThrow(
      'NFT transaction failed verification'
    );
  });

  it('rejects a receipt for a different transaction even for delegated accounts', async () => {
    const { client, adapter } = fixture();
    const receipt = await client.waitForTransactionReceipt();
    client.waitForTransactionReceipt.mockResolvedValue({
      ...receipt, transactionHash: '0x' + '55'.repeat(32),
    });
    await expect(adapter.execute(nft, declaration, { level: 4 }, contractAbi)).rejects.toThrow(
      'NFT transaction failed verification'
    );
  });

  it('rejects a reverted receipt', async () => {
    const { client, adapter } = fixture();
    const receipt = await client.waitForTransactionReceipt();
    client.waitForTransactionReceipt.mockResolvedValue({ ...receipt, status: 'reverted' });
    await expect(adapter.execute(nft, declaration, { level: 4 }, contractAbi)).rejects.toThrow(
      'NFT transaction failed verification'
    );
  });

  it('encodes an arbitrary package ABI and sends zero ETH without a quote even when payable', async () => {
    const { client, wallet, adapter } = fixture();
    await adapter.execute(nft, declaration, { level: 4 }, contractAbi);
    expect(client.readContract).not.toHaveBeenCalled();
    const request = wallet.writeContract.mock.calls[0]![0];
    expect(request.value).toBe(0n);
    expect(encodeFunctionData(request)).toBe(
      encodeFunctionData({ abi: contractAbi, functionName: 'adjust', args: [7n, 4] })
    );
  });

  it('quotes the same arguments and caller and displays the actual quoted payment', async () => {
    const { client, wallet, adapter } = fixture();
    const confirm = vi.fn();
    await adapter.execute(
      nft,
      { ...declaration, payment: { quote: 'priceFor(uint256,uint8)' } },
      { level: 4 },
      contractAbi,
      { confirm }
    );
    expect(client.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address, account: caller, functionName: 'priceFor', args: [7n, 4] })
    );
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'adjust', args: [7n, 4], value: 10000000000000000n })
    );
    expect(wallet.writeContract).toHaveBeenCalledWith(
      expect.objectContaining({ value: 10000000000000000n })
    );
  });

  it('discovers a payable function quote in the ABI without payment metadata', async () => {
    const { client, wallet, adapter } = fixture();
    const quotedAbi = [
      ...contractAbi,
      ...parseAbi(['function quoteAdjust(uint256,uint8) view returns (uint256)']),
    ];
    await adapter.execute(nft, declaration, { level: 4 }, quotedAbi);
    await adapter.execute(
      nft,
      { ...declaration, payment: { quote: 'obsoleteQuote()' } },
      { level: 4 },
      quotedAbi
    );
    expect(client.readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        functionName: 'quoteAdjust',
        args: [7n, 4],
        account: caller,
      })
    );
    expect(wallet.writeContract).toHaveBeenCalledWith(
      expect.objectContaining({ value: 10000000000000000n })
    );
  });

  it('does not request a quote for a nonpayable function', async () => {
    const { client, wallet, adapter } = fixture();
    const quotedAbi = [
      ...contractAbi,
      ...parseAbi(['function quoteInspect(uint256,uint8) view returns (uint256)']),
    ];
    await adapter.execute(
      nft,
      { ...declaration, function: 'inspect(uint256,uint8)' },
      { level: 4 },
      quotedAbi
    );
    expect(client.readContract).not.toHaveBeenCalled();
    expect(wallet.writeContract).toHaveBeenCalledWith(expect.objectContaining({ value: 0n }));
  });

  it('stops when an automatically discovered quote fails or has incompatible arguments', async () => {
    const { client, wallet, adapter } = fixture();
    client.readContract.mockRejectedValue(new Error('Quote failed'));
    const quotedAbi = [
      ...contractAbi,
      ...parseAbi(['function quoteAdjust(uint256,uint8) view returns (uint256)']),
    ];
    await expect(adapter.execute(nft, declaration, { level: 4 }, quotedAbi)).rejects.toThrow(
      'Quote failed'
    );
    const wrongAbi = [
      ...contractAbi,
      ...parseAbi(['function quoteAdjust(uint256) view returns (uint256)']),
    ];
    await expect(adapter.execute(nft, declaration, { level: 4 }, wrongAbi)).rejects.toThrow(/ABI/);
    expect(wallet.writeContract).not.toHaveBeenCalled();
  });

  it.each([false, true])('verifies a paid package mint with a relayed receipt: %s', async (relayed) => {
    const transferAbi = parseAbi([
      'event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)',
    ]);
    const { adapter, wallet, client } = fixture([
      {
        address,
        topics: encodeEventTopics({
          abi: transferAbi,
          eventName: 'Transfer',
          args: { from: zeroAddress, to: caller, tokenId: 7n },
        }),
        data: '0x',
      },
    ]);
    if (relayed) {
      const receipt = await client.waitForTransactionReceipt();
      client.waitForTransactionReceipt.mockResolvedValue({ ...receipt, from: anchor, to: caller });
      Object.assign(client, { getCode: vi.fn().mockResolvedValue('0xef0100' + anchor.slice(2)) });
    }
    vi.spyOn(adapter, 'ownershipAt').mockResolvedValue({
      status: 'minted',
      holder: caller,
      blockNumber: '100',
    });
    const confirm = vi.fn();
    await adapter.mint(nft, caller, {
      confirm,
      call: {
        abi: contractAbi,
        declaration: {
          target: 'bound_nft',
          function: 'createAsset(address,uint256)',
          arguments: [{ input: 'recipient' }, { binding: 'nft.id' }],
        },
      },
    });
    expect(wallet.writeContract).toHaveBeenCalledWith(
      expect.objectContaining({ functionName: 'createAsset', value: 10000000000000000n })
    );
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'mint', value: 10000000000000000n })
    );
  });

  it('still rejects a relayed mint when the expected Transfer event is missing', async () => {
    const { client, adapter } = fixture();
    const receipt = await client.waitForTransactionReceipt();
    client.waitForTransactionReceipt.mockResolvedValue({ ...receipt, from: anchor, to: caller });
    Object.assign(client, { getCode: vi.fn().mockResolvedValue('0xef0100' + anchor.slice(2)) });
    await expect(adapter.mint(nft, caller, {
      call: {
        abi: contractAbi,
        declaration: {
          target: 'bound_nft', function: 'createAsset(address,uint256)',
          arguments: [{ input: 'recipient' }, { binding: 'nft.id' }],
        },
      },
    })).rejects.toThrow('Expected NFT Transfer missing from receipt');
  });

  it('stops on a failed quote and rejects payment on a nonpayable function', async () => {
    const { client, wallet, adapter } = fixture();
    client.readContract.mockRejectedValue(new Error('Quote failed'));
    await expect(
      adapter.execute(
        nft,
        { ...declaration, payment: { quote: 'priceFor(uint256,uint8)' } },
        { level: 4 },
        contractAbi
      )
    ).rejects.toThrow('Quote failed');
    await expect(
      adapter.execute(
        nft,
        {
          ...declaration,
          function: 'inspect(uint256,uint8)',
          payment: { quote: 'priceFor(uint256,uint8)' },
        },
        { level: 4 },
        contractAbi
      )
    ).rejects.toThrow(/payable/);
    expect(wallet.writeContract).not.toHaveBeenCalled();
  });

  it('rejects widget-supplied payment, out-of-range arguments and ABI mismatches', async () => {
    const { wallet, adapter } = fixture();
    await expect(
      adapter.execute(nft, declaration, { level: 4, value: '100' }, contractAbi)
    ).rejects.toThrow(/arguments/);
    await expect(adapter.execute(nft, declaration, { level: 11 }, contractAbi)).rejects.toThrow(
      /maximum/
    );
    await expect(adapter.execute(nft, declaration, { level: 4 }, [])).rejects.toThrow(/ABI/);
    expect(wallet.writeContract).not.toHaveBeenCalled();
  });

  it('collects multiple bound public events without assuming their application names or payloads', async () => {
    const eventAbi = parseAbi([
      'event PublicEvent(bytes32 indexed subjectId,address indexed source,string eventType,bytes data,uint64 timestamp)',
    ]);
    const event = (name: string, logIndex: number) => ({
      address: anchor,
      topics: encodeEventTopics({
        abi: eventAbi,
        eventName: 'PublicEvent',
        args: { subjectId: toHex(7, { size: 32 }), source: address },
      }),
      data: encodeAbiParameters(
        [{ type: 'string' }, { type: 'bytes' }, { type: 'uint64' }],
        [name, '0x1234', 100n]
      ),
      logIndex,
    });
    const { adapter } = fixture([event('changed', 0), event('audited', 1)]);
    const result = await adapter.execute(nft, declaration, { level: 4 }, contractAbi);
    expect(result.events.map((event) => event.eventType)).toEqual(['changed', 'audited']);
  });
});
