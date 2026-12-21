import type { EventChain } from 'eqty-core';
import {
  decodeEventLog,
  encodeAbiParameters,
  getAddress,
  getContractAddress,
  keccak256,
  parseAbi,
  recoverTransactionAddress,
  serializeTransaction,
  zeroAddress,
  verifyTypedData,
} from 'viem';
import type { PublicClient, WalletClient, Hash } from 'viem';
import {
  validateNft,
  type NftChainAdapter,
  type NftSendOptions,
  type NftInput,
  type NftObject,
  type EmittedPublicEventReceipt,
} from '@ownables/core';

const abi = parseAbi([
  'function supportsInterface(bytes4) view returns (bool)',
  'function anchor() view returns (address)',
  'function eqty() view returns (address)',
  'function eqtyToken() view returns (address)',
  'function ownerOf(uint256) view returns (address)',
  'function quoteRequest() view returns (uint256)',
  'function mint(address,uint256)',
  'function setMood(uint256,uint8) payable',
  'function safeTransferFrom(address,address,uint256)',
  'error ERC721NonexistentToken(uint256 tokenId)',
  'event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)',
  'event PublicEvent(bytes32 indexed subjectId,address indexed source,string eventType,bytes data,uint64 timestamp)',
]);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const noCode = (code: unknown) => !code || code === '0x';

/** Only this adapter constructs EVM transactions. A widget cannot provide target or calldata. */
export class NftService implements NftChainAdapter {
  readonly account?: string;
  private readonly proofs = new Map<string, { issuer: string; deploymentBlock: string }>();
  constructor(
    private readonly client: PublicClient,
    private readonly wallet: WalletClient | undefined,
    private readonly anchorAddress: string,
    account?: string
  ) {
    if (account) this.account = getAddress(account);
  }
  async verifyGenesis(chain: EventChain) {
    if (chain.events.length !== 1) throw new Error('NFT Ownable must have one signed genesis');
    if (chain.isPartial()) throw new Error('NFT publication must start at genesis');
    await chain.validate(async (address, domain, types, message, signature) =>
      verifyTypedData({ address: getAddress(address), domain: { ...domain, chainId: chain.networkId }, types, message, signature: signature as Hash, primaryType: 'Event' }),
    );
  }

  private async chain(input: NftInput) {
    if (input.network !== `eip155:${await this.client.getChainId()}`)
      throw new Error('NFT network does not match RPC chain');
  }
  private read(
    address: string,
    functionName: string,
    args: readonly unknown[] = [],
    blockNumber?: bigint
  ): Promise<any> {
    return this.client.readContract({
      address: getAddress(address),
      abi,
      functionName,
      args,
      blockNumber,
    } as any);
  }
  async verifyCollection(input: NftInput, issuer: string) {
    await this.chain(input);
    const address = getAddress(input.address);
    if (noCode(await this.client.getCode({ address })))
      throw new Error('NFT collection is not deployed');
    const key = `${input.network}:${address}`;
    let proof = this.proofs.get(key);
    if (!proof) {
      let low = 0n,
        high = await this.client.getBlockNumber();
      // Direct non-upgradeable profile: locate creation using historical RPC state.
      while (low < high) {
        const middle = (low + high) / 2n;
        if (noCode(await this.client.getCode({ address, blockNumber: middle }))) low = middle + 1n;
        else high = middle;
      }
      const block = await this.client.getBlock({ blockNumber: low, includeTransactions: true });
      let creator: string | undefined;
      for (const transaction of block.transactions) {
        if (typeof transaction === 'string' || transaction.to !== null) continue;
        const receipt = await this.client.getTransactionReceipt({ hash: transaction.hash });
        if (
          receipt.status !== 'success' ||
          !receipt.contractAddress ||
          !same(receipt.contractAddress, address) ||
          !same(receipt.blockHash, block.hash)
        )
          continue;
        const tx = transaction as any;
        const serialized = serializeTransaction(
          { ...tx, data: tx.input },
          {
            r: tx.r,
            s: tx.s,
            ...(tx.yParity !== undefined ? { yParity: tx.yParity } : { v: tx.v }),
          }
        );
        creator = await recoverTransactionAddress({ serializedTransaction: serialized });
        if (
          !same(keccak256(serialized), transaction.hash) ||
          !same(creator, transaction.from) ||
          !same(creator, receipt.from) ||
          !same(
            getContractAddress({
              from: creator as `0x${string}`,
              nonce: BigInt(transaction.nonce),
            }),
            address
          )
        )
          throw new Error('Invalid deployment signature');
        break;
      }
      if (!creator) throw new Error('Unsupported NFT deployment: direct creation proof required');
      proof = { issuer: creator, deploymentBlock: low.toString() };
      this.proofs.set(key, proof);
    }
    if (!same(proof.issuer, issuer))
      throw new Error('NFT deployment signer differs from Ownable issuer');
    if (!(await this.read(address, 'supportsInterface', ['0x80ac58cd'])))
      throw new Error('Contract is not ERC-721');
    if (!same(await this.read(address, 'anchor'), this.anchorAddress))
      throw new Error('NFT Anchor configuration mismatch');
    if (!same(await this.read(address, 'eqty'), await this.read(this.anchorAddress, 'eqtyToken')))
      throw new Error('NFT EQTY configuration mismatch');
    return { deploymentBlock: proof.deploymentBlock };
  }
  async ownership(input: NftObject) {
    return this.ownershipAt(input, await this.client.getBlockNumber({ cacheTime: 0 }));
  }

  async ownershipAt(input: NftObject, blockNumber: bigint) {
    const nft = validateNft(input);
    await this.chain(nft);
    try {
      const holder = await this.read(nft.address, 'ownerOf', [BigInt(nft.id)], blockNumber);
      if (same(holder, zeroAddress)) throw new Error('Invalid zero NFT holder');
      return {
        status: 'minted' as const,
        holder: getAddress(holder),
        blockNumber: blockNumber.toString(),
      };
    } catch (error) {
      let cause: any = error;
      while (cause) {
        if (cause.data?.errorName === 'ERC721NonexistentToken')
          return { status: 'unminted' as const, blockNumber: blockNumber.toString() };
        cause = cause.cause;
      }
      throw error;
    }
  }
  private async send(
    nft: NftObject,
    functionName: string,
    args: readonly unknown[],
    value = 0n,
    options?: NftSendOptions
  ) {
    await this.chain(nft);
    if (!this.wallet || !this.account) throw new Error('NFT operation requires a wallet');
    if (!(await this.wallet.getAddresses()).some((address) => same(address, this.account!)))
      throw new Error('Signing account changed');
    if ((await this.wallet.getChainId()) !== (await this.client.getChainId()))
      throw new Error('Signing network changed');
    const { request } = await this.client.simulateContract({
      address: getAddress(nft.address),
      abi,
      functionName,
      args,
      account: getAddress(this.account),
      value,
    } as any);
    if (options?.confirm && (functionName === 'mint' || functionName === 'setMood')) {
      const gas = await this.client.estimateContractGas(request as any);
      const display =
        functionName === 'mint' ? { recipient: String(args[0]) } : { mood: Number(args[1]) };
      await options.confirm({ nft, method: functionName, value, gas, ...display });
      if (
        (await this.wallet.getChainId()) !== (await this.client.getChainId()) ||
        !(await this.wallet.getAddresses()).some((address) => same(address, this.account!))
      )
        throw new Error('Signing context changed');
    }
    const hash = await this.wallet.writeContract({
      ...request,
      account: this.wallet.account ?? getAddress(this.account),
    } as any);
    await options?.submitted?.(hash);
    const receipt = await this.client.waitForTransactionReceipt({ hash });
    if (
      receipt.status !== 'success' ||
      !same(receipt.to!, nft.address) ||
      !same(receipt.from, this.account)
    )
      throw new Error('NFT transaction failed verification');
    return {
      receipt,
      transactionHash: receipt.transactionHash as string,
      blockNumber: receipt.blockNumber.toString(),
    };
  }
  private verifyTransfer(logs: readonly any[], nft: NftObject, from: string, to: string) {
    const matches = logs.filter((log) => {
      if (!same(log.address, nft.address)) return false;
      try {
        const event = decodeEventLog({ abi, ...log }) as any;
        return (
          event.eventName === 'Transfer' &&
          event.args.tokenId === BigInt(nft.id) &&
          same(event.args.from, from) &&
          same(event.args.to, to)
        );
      } catch {
        return false;
      }
    });
    if (matches.length !== 1) throw new Error('Expected NFT Transfer missing from receipt');
  }
  async mint(nft: NftObject, recipient: string, options?: NftSendOptions) {
    const tx = await this.send(nft, 'mint', [getAddress(recipient), BigInt(nft.id)], 0n, options);
    this.verifyTransfer(tx.receipt.logs, nft, zeroAddress, recipient);
    const owner = await this.ownershipAt(nft, tx.receipt.blockNumber);
    if (owner.status !== 'minted' || !same(owner.holder, recipient))
      throw new Error('Mint recipient verification failed');
    return { transactionHash: tx.transactionHash, blockNumber: tx.blockNumber };
  }
  async transfer(nft: NftObject, recipient: string) {
    const tx = await this.send(nft, 'safeTransferFrom', [
      getAddress(this.account!),
      getAddress(recipient),
      BigInt(nft.id),
    ]);
    this.verifyTransfer(tx.receipt.logs, nft, this.account!, recipient);
    const owner = await this.ownershipAt(nft, tx.receipt.blockNumber);
    if (owner.status !== 'minted' || !same(owner.holder, recipient))
      throw new Error('Transfer recipient verification failed');
    return { transactionHash: tx.transactionHash, blockNumber: tx.blockNumber };
  }
  async setMood(nft: NftObject, mood: number, options?: NftSendOptions) {
    if (!Number.isInteger(mood) || mood < 0 || mood > 4) throw new Error('Invalid mood');
    const quote = await this.read(nft.address, 'quoteRequest');
    const tx = await this.send(nft, 'setMood', [BigInt(nft.id), mood], quote, options);
    const events: EmittedPublicEventReceipt[] = [];
    for (const log of tx.receipt.logs) {
      if (!same(log.address, this.anchorAddress)) continue;
      try {
        const event = decodeEventLog({ abi, ...log }) as any;
        if (
          event.eventName !== 'PublicEvent' ||
          !same(event.args.source, nft.address) ||
          BigInt(event.args.subjectId) !== BigInt(nft.id) ||
          event.args.eventType !== 'set_mood' ||
          !same(
            event.args.data,
            encodeAbiParameters([{ type: 'uint256' }, { type: 'uint8' }], [BigInt(nft.id), mood])
          )
        )
          continue;
        events.push({
          subjectId: event.args.subjectId,
          source: event.args.source,
          eventType: event.args.eventType,
          data: event.args.data,
          timestamp: Number(event.args.timestamp),
          blockNumber: Number(tx.receipt.blockNumber),
          transactionHash: tx.transactionHash,
          transactionIndex: tx.receipt.transactionIndex,
          logIndex: log.logIndex,
        });
      } catch {
        /* Other Anchor logs are not this action's event. */
      }
    }
    if (events.length !== 1) throw new Error('Expected NFT public event missing from receipt');
    return { transactionHash: tx.transactionHash, blockNumber: tx.blockNumber, event: events[0]! };
  }
}
