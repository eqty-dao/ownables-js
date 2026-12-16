import { NftService } from './Nft.service.js';
import {
  AnchorClient,
  Binary,
  Event,
  type EventChain,
  Message,
  ViemContract,
  ViemSigner,
} from 'eqty-core';
import type { Chain, PublicClient, WalletClient } from 'viem';
import {
  createPublicClient,
  createWalletClient,
  custom,
  decodeEventLog,
  getAddress,
  parseAbiItem,
  toHex,
  zeroAddress,
} from 'viem';
import { base, baseSepolia } from 'viem/chains';
import type {
  AnchorValidationPair,
  AnchorValidationRecord,
  AnchorValidationResult,
  IndexedPublicEvent,
} from '@ownables/core';
import type {
  AnchorClientLike,
  AnchorFeeReader,
  AnchorTxOptions,
  EqtyTokenReader,
  EQTYServiceDeps,
  PublicEventClientLike,
} from '../types/EQTY.js';

const PUBLIC_EVENT_ABI = parseAbiItem(
  'event PublicEvent(bytes32 indexed subjectId, address indexed source, string eventType, bytes data, uint64 timestamp)'
);
const ZERO_ANCHOR_VALUE = Binary.fromHex(`0x${'0'.repeat(64)}`);
const normalizeAnchorValidationPairs = (...anchors: any[]): AnchorValidationPair[] =>
  anchors.map((anchor) =>
    anchor instanceof Binary || 'hex' in anchor
      ? {
          key: anchor instanceof Binary ? anchor : Binary.fromHex(anchor.hex),
          value: ZERO_ANCHOR_VALUE,
        }
      : {
          key: anchor.key instanceof Binary ? anchor.key : Binary.fromHex(anchor.key.hex),
          value: anchor.value instanceof Binary ? anchor.value : Binary.fromHex(anchor.value.hex),
        }
  );
const buildAnchorValidationResult = (
  pairs: AnchorValidationPair[],
  records: Array<AnchorValidationRecord | undefined>
): AnchorValidationResult => {
  const result: AnchorValidationResult = {
    verified: pairs.length > 0,
    anchors: {},
    map: {},
    details: {},
  };
  pairs.forEach((pair, index) => {
    const record = records[index] ?? {
      key: pair.key.hex,
      expectedValue: pair.value.hex,
      value: pair.value.hex,
      verified: pair.value.hex === ZERO_ANCHOR_VALUE.hex,
      source: 'provider',
    };
    result.anchors[pair.key.hex] = record.transactionHash;
    result.map[pair.key.hex] = record.value;
    result.details[pair.key.hex] = record;
    if (!record.transactionHash || !record.verified) result.verified = false;
  });
  return result;
};

/**
 * EQTYService
 */
export default class EQTYService {
  get nft(): NftService {
    return this.nftAdapter ??= new NftService(this.publicClient, this.walletClient, this.anchorContractAddress, this.address);
  }
  private nftAdapter?: NftService;
  private publicClient: PublicClient;
  private walletClient: WalletClient;
  private anchorClient: AnchorClientLike;
  private publicEventClient: PublicEventClientLike;
  private feeReader: AnchorFeeReader;
  private anchorQueue: Array<{ key: Binary; value: Binary }> = [];
  public readonly signer: ViemSigner;
  private readonly logger: Pick<Console, 'debug' | 'info' | 'warn' | 'error'>;
  private readonly eqtyTokenOverride;
  private readonly anchorContractAddress: `0x${string}`;

  private getChain(deps: EQTYServiceDeps): Chain | undefined {
    if (deps.anchor?.chain) {
      return deps.anchor.chain;
    }

    switch (this.chainId) {
      case base.id:
        return base;
      case baseSepolia.id:
        return baseSepolia;
      default:
        return undefined;
    }
  }

  public constructor(
    public readonly address: string,
    public readonly chainId: number,
    walletClient?: WalletClient,
    publicClient?: PublicClient,
    ethereumProvider?: any,
    deps: EQTYServiceDeps = {}
  ) {
    const chain = this.getChain(deps);
    const eth = ethereumProvider;
    if (!deps.anchor?.contractAddress) {
      throw new Error('Anchor contract address is required. Provide deps.anchor.contractAddress.');
    }
    this.anchorContractAddress = deps.anchor.contractAddress;

    this.walletClient =
      walletClient ||
      (() => {
        if (!eth)
          throw new Error(
            'No Ethereum provider found. Provide walletClient/publicClient or ethereumProvider.'
          );
        if (!chain) {
          throw new Error(`Unsupported chain ID: ${this.chainId}`);
        }
        return createWalletClient({
          account: getAddress(address),
          chain,
          transport: custom(eth),
        }) as WalletClient;
      })();

    this.publicClient =
      publicClient ||
      (() => {
        if (!eth)
          throw new Error(
            'No Ethereum provider found. Provide walletClient/publicClient or ethereumProvider.'
          );
        if (!chain) {
          throw new Error(`Unsupported chain ID: ${this.chainId}`);
        }
        return createPublicClient({
          chain,
          transport: custom(eth),
        }) as PublicClient;
      })();

    if (deps.anchorClient) {
      this.anchorClient = deps.anchorClient;
    } else {
      const contract = new ViemContract(
        this.publicClient,
        this.walletClient,
        this.anchorContractAddress
      );
      this.anchorClient = new AnchorClient(contract) as unknown as AnchorClientLike;
    }

    this.publicEventClient = deps.publicEventClient ?? {
      emitPublicEvent: async (
        subjectId: string,
        eventType: string,
        data: Uint8Array,
        txOptions?: AnchorTxOptions
      ) => {
        const transactionHash = await (this.walletClient as any).writeContract({
          account: (this.walletClient as any).account,
          address: this.anchorContractAddress,
          abi: [
            {
              type: 'function',
              name: 'emitPublicEvent',
              stateMutability: 'payable',
              inputs: [
                { name: 'subjectId', type: 'bytes32' },
                { name: 'eventType', type: 'string' },
                { name: 'data', type: 'bytes' },
              ],
              outputs: [],
            },
          ],
          functionName: 'emitPublicEvent',
          args: [subjectId, eventType, toHex(data)],
          value: txOptions?.value,
        });
        const receipt = await (this.publicClient as any).waitForTransactionReceipt({
          hash: transactionHash,
        });
        const log = receipt.logs.find((entry: any) => {
          if (entry.address?.toLowerCase?.() !== this.anchorContractAddress.toLowerCase()) {
            return false;
          }

          try {
            const decoded = decodeEventLog({
              abi: [PUBLIC_EVENT_ABI],
              data: entry.data,
              topics: entry.topics,
            });

            return (
              decoded.eventName === 'PublicEvent' &&
              (decoded.args.subjectId as string).toLowerCase() === subjectId.toLowerCase()
            );
          } catch {
            return false;
          }
        });

        if (!log) {
          throw new Error('PublicEvent log not found in transaction receipt');
        }

        const decoded = decodeEventLog({
          abi: [PUBLIC_EVENT_ABI],
          data: log.data,
          topics: log.topics,
        });
        const args = decoded.args as {
          subjectId: string;
          source: string;
          eventType: string;
          data: string | Uint8Array;
          timestamp?: bigint;
        };

        return {
          subjectId: args.subjectId,
          source: args.source,
          eventType: args.eventType,
          data:
            typeof args.data === 'string'
              ? Binary.fromHex(args.data).hex
              : new Binary(args.data).hex,
          blockNumber: Number(receipt.blockNumber),
          transactionHash,
          transactionIndex: Number(receipt.transactionIndex ?? receipt.index ?? 0),
          logIndex: Number(log.logIndex),
          ...(args.timestamp !== undefined ? { timestamp: Number(args.timestamp) } : {}),
        };
      },
    };

    this.feeReader = deps.feeReader ?? this;

    this.signer = deps.signer ?? new ViemSigner(this.walletClient);
    this.logger = deps.logger ?? console;
    this.eqtyTokenOverride = deps.eqtyToken;
  }

  async anchor(
    ...anchors:
      | Array<{
          key: { hex: string } | Binary;
          value: { hex: string } | Binary;
        }>
      | Array<{ hex: string } | Binary>
  ): Promise<void> {
    if (anchors.length === 0) return;
    const toBinary = (b: any) => (b instanceof Binary ? b : Binary.fromHex(b.hex));
    const first = anchors[0] as any;

    if (first instanceof Binary || (first && (first as any).hex)) {
      const list = (anchors as Array<any>).map((b) => toBinary(b));
      for (const val of list) {
        this.anchorQueue.push({ key: val, value: ZERO_ANCHOR_VALUE });
      }
    } else {
      const list = (anchors as Array<any>).map(({ key, value }) => ({
        key: toBinary(key),
        value: toBinary(value),
      }));
      this.anchorQueue.push(...list);
    }
  }

  async submitAnchors(txOptions?: AnchorTxOptions): Promise<string | undefined> {
    if (this.anchorQueue.length === 0) return undefined;

    const payload = this.anchorQueue.slice();
    this.anchorQueue = [];
    try {
      const nextTxOptions = txOptions ?? (await this.resolveAnchorTxOptions(payload.length));
      return await this.anchorClient.anchor(payload, nextTxOptions);
    } catch (err) {
      this.anchorQueue.unshift(...payload);
      throw err;
    }
  }

  async emitPublicEvent(
    subjectId: string,
    eventType: string,
    data: Uint8Array,
    txOptions?: AnchorTxOptions
  ) {
    const nextTxOptions = txOptions ?? (await this.resolveAnchorTxOptions(1));
    return this.publicEventClient.emitPublicEvent(subjectId, eventType, data, nextTxOptions);
  }

  async getAnchorEqtyAllowance(): Promise<bigint> {
    const eqtyTokenAddress = await this.feeReader.eqtyToken();
    if (eqtyTokenAddress === zeroAddress) {
      return 0n;
    }

    const eqtyToken: EqtyTokenReader = this.eqtyTokenOverride ?? {
      allowance: async (owner: string, spender: string) =>
        (await (this.publicClient as any).readContract({
          address: eqtyTokenAddress as `0x${string}`,
          abi: [
            {
              name: 'allowance',
              type: 'function',
              stateMutability: 'view',
              inputs: [
                { name: 'owner', type: 'address' },
                { name: 'spender', type: 'address' },
              ],
              outputs: [{ name: 'remaining', type: 'uint256' }],
            },
          ],
          functionName: 'allowance',
          args: [owner, spender],
        })) as bigint,
    };

    return eqtyToken.allowance(this.address, this.anchorContractAddress);
  }

  async setAnchorEqtyAllowance(amount: bigint): Promise<string> {
    if (amount < 0n) {
      throw new Error('EQTY allowance amount must be non-negative');
    }

    const eqtyTokenAddress = await this.feeReader.eqtyToken();
    if (eqtyTokenAddress === zeroAddress) {
      throw new Error('Anchor contract does not expose an EQTY token');
    }

    if (this.eqtyTokenOverride?.approve) {
      return this.eqtyTokenOverride.approve(this.anchorContractAddress, amount);
    }

    const account = (this.walletClient as any).account;
    if (!account) {
      throw new Error('Wallet client account is required for EQTY allowance updates');
    }

    return (this.walletClient as any).writeContract({
      account,
      address: eqtyTokenAddress as `0x${string}`,
      abi: [
        {
          name: 'approve',
          type: 'function',
          stateMutability: 'nonpayable',
          inputs: [
            { name: 'spender', type: 'address' },
            { name: 'amount', type: 'uint256' },
          ],
          outputs: [{ name: 'approved', type: 'bool' }],
        },
      ],
      functionName: 'approve',
      args: [this.anchorContractAddress, amount],
    });
  }

  async quoteEqtyCost(count: bigint): Promise<bigint> {
    return (await (this.publicClient as any).readContract({
      address: this.anchorContractAddress,
      abi: [
        {
          name: 'quoteEqtyCost',
          type: 'function',
          stateMutability: 'view',
          inputs: [{ name: 'count', type: 'uint256' }],
          outputs: [{ name: 'cost', type: 'uint256' }],
        },
      ],
      functionName: 'quoteEqtyCost',
      args: [count],
    })) as bigint;
  }

  async quoteEthCost(count: bigint): Promise<bigint> {
    return (await (this.publicClient as any).readContract({
      address: this.anchorContractAddress,
      abi: [
        {
          name: 'quoteEthCost',
          type: 'function',
          stateMutability: 'view',
          inputs: [{ name: 'count', type: 'uint256' }],
          outputs: [{ name: 'cost', type: 'uint256' }],
        },
      ],
      functionName: 'quoteEthCost',
      args: [count],
    })) as bigint;
  }

  async eqtyToken(): Promise<string> {
    return (await (this.publicClient as any).readContract({
      address: this.anchorContractAddress,
      abi: [
        {
          name: 'eqtyToken',
          type: 'function',
          stateMutability: 'view',
          inputs: [],
          outputs: [{ name: 'token', type: 'address' }],
        },
      ],
      functionName: 'eqtyToken',
      args: [],
    })) as string;
  }

  async allowance(owner: string, spender: string): Promise<bigint> {
    return (await (this.publicClient as any).readContract({
      address: spender as `0x${string}`,
      abi: [
        {
          name: 'allowance',
          type: 'function',
          stateMutability: 'view',
          inputs: [
            { name: 'owner', type: 'address' },
            { name: 'spender', type: 'address' },
          ],
          outputs: [{ name: 'remaining', type: 'uint256' }],
        },
      ],
      functionName: 'allowance',
      args: [owner, spender],
    })) as bigint;
  }

  private async resolveAnchorTxOptions(count: number): Promise<AnchorTxOptions> {
    const batchSize = BigInt(count);
    const quotedEqtyCost = await this.feeReader.quoteEqtyCost(batchSize);

    if (quotedEqtyCost === 0n) {
      return { value: 0n };
    }

    const allowance = await this.getAnchorEqtyAllowance();
    if (allowance >= quotedEqtyCost) {
      return { value: 0n };
    }

    const quotedEthCost = await this.feeReader.quoteEthCost(batchSize);
    return { value: quotedEthCost };
  }

  async sign(...subjects: Array<Event | Message>): Promise<void> {
    for (const subject of subjects) {
      await subject.signWith(this.signer);
    }
  }

  async validateAnchors(...anchors: any[]): Promise<AnchorValidationResult> {
    if (anchors.length === 0) {
      return { verified: false, anchors: {}, map: {}, details: {} };
    }

    const contractAddress = this.anchorContractAddress;
    const anchorPairs = normalizeAnchorValidationPairs(...anchors);

    const anchoredEvent = parseAbiItem(
      'event Anchored(bytes32 indexed key, bytes32 value, address indexed sender, uint64 timestamp)'
    );

    const currentBlock = await (this.publicClient as any).getBlockNumber();
    const maxBlockRange = BigInt(100000);
    const fromBlock = currentBlock > maxBlockRange ? currentBlock - maxBlockRange : BigInt(0);

    const records = [];
    for (const { key, value } of anchorPairs) {
      try {
        const logs = await (this.publicClient as any).getLogs({
          address: contractAddress as `0x${string}`,
          event: anchoredEvent,
          args: {
            key: key.hex as `0x${string}`,
          },
          fromBlock: fromBlock,
          toBlock: currentBlock,
        });

        if (logs.length > 0) {
          const latestLog = logs[logs.length - 1];
          const logValue = (latestLog.args as any).value;
          const normalizedLogValue =
            typeof logValue === 'string' ? logValue.toLowerCase() : value.hex.toLowerCase();
          records.push({
            key: key.hex,
            expectedValue: value.hex.toLowerCase(),
            value: normalizedLogValue,
            transactionHash: latestLog.transactionHash,
            verified:
              value.hex === ZERO_ANCHOR_VALUE.hex || normalizedLogValue === value.hex.toLowerCase(),
            source: 'provider' as const,
            ...(latestLog.args?.timestamp !== undefined
              ? { timestamp: Number(latestLog.args.timestamp) }
              : {}),
            ...(latestLog.blockNumber !== undefined
              ? { blockNumber: Number(latestLog.blockNumber) }
              : {}),
            ...(latestLog.transactionIndex !== undefined
              ? { transactionIndex: Number(latestLog.transactionIndex) }
              : {}),
            ...(latestLog.logIndex !== undefined ? { logIndex: Number(latestLog.logIndex) } : {}),
          });
        } else {
          records.push(undefined);
        }
      } catch (error) {
        this.logger.error(`Failed to verify anchor ${key.hex}:`, error);
        records.push(undefined);
      }
    }

    return buildAnchorValidationResult(anchorPairs, records);
  }

  async validateOwnableAnchors(chain: EventChain): Promise<AnchorValidationResult> {
    if (chain.networkId !== this.chainId) {
      throw new Error('Ownable anchor evidence requested on a different network');
    }
    const pairs = normalizeAnchorValidationPairs(...chain.anchorMap);
    if (!pairs.length) return buildAnchorValidationResult(pairs, []);

    const head = await this.publicClient.getBlockNumber();
    const anchoredEvent = parseAbiItem(
      'event Anchored(bytes32 indexed key, bytes32 value, address indexed sender, uint64 timestamp)'
    );
    const records: Array<AnchorValidationRecord | undefined> = [];
    for (const { key, value, signer } of chain.anchorMap) {
      const expectedKey = key.hex.toLowerCase();
      const expectedValue = value.hex.toLowerCase();
      const sender = getAddress(signer.toLowerCase());
      const query = async (fromBlock: bigint, toBlock: bigint) =>
        this.publicClient.getLogs({
          address: this.anchorContractAddress,
          event: anchoredEvent,
          args: { key: expectedKey as `0x${string}`, sender },
          strict: true,
          fromBlock,
          toBlock,
        });
      const recentStart = head > 9_999n ? head - 9_999n : 0n;
      let logs = await query(recentStart, head);
      if (!logs.length && recentStart > 0n) {
        // Filter by both indexed topics across history, rather than trusting a stale receipt.
        logs = await query(0n, recentStart - 1n);
      }

      let latest: AnchorValidationRecord | undefined;
      for (const log of logs) {
        if (
          log.removed ||
          !log.transactionHash ||
          log.blockNumber == null ||
          log.transactionIndex == null ||
          log.logIndex == null ||
          log.args.key?.toLowerCase() !== expectedKey ||
          log.args.sender?.toLowerCase() !== sender.toLowerCase() ||
          typeof log.args.value !== 'string' ||
          !/^0x[0-9a-f]{64}$/i.test(log.args.value)
        ) {
          throw new Error(`Malformed authoritative anchor log for ${expectedKey}`);
        }
        const blockNumber = Number(log.blockNumber);
        if (!Number.isSafeInteger(blockNumber)) throw new Error('Invalid anchor block number');
        const position = [blockNumber, log.transactionIndex, log.logIndex] as const;
        if (
          latest &&
          (position[0] < latest.blockNumber! ||
            (position[0] === latest.blockNumber! && position[1] < latest.transactionIndex!) ||
            (position[0] === latest.blockNumber! &&
              position[1] === latest.transactionIndex! &&
              position[2] <= latest.logIndex!))
        ) {
          continue;
        }
        const actualValue = log.args.value.toLowerCase();
        latest = {
          key: key.hex,
          expectedValue,
          value: actualValue,
          transactionHash: log.transactionHash,
          timestamp: Number(log.args.timestamp),
          blockNumber,
          transactionIndex: log.transactionIndex,
          logIndex: log.logIndex,
          verified: actualValue === expectedValue,
          source: 'provider',
        };
      }
      records.push(latest);
    }
    return buildAnchorValidationResult(pairs, records);
  }

  async getOwnablePublicEvents(
    chain: EventChain,
    anchors: AnchorValidationResult
  ): Promise<IndexedPublicEvent[]> {
    if (chain.networkId !== this.chainId) {
      throw new Error('Ownable public evidence requested on a different network');
    }
    // The verifier will return pending until it has complete private anchor evidence.
    if (!anchors.verified) return [];

    const subjectId = Binary.fromHex(chain.id).hash().hex as `0x${string}`;
    const blocks = chain.anchorMap.map(({ key }) => anchors.details[key.hex]?.blockNumber);
    if (!blocks.length || blocks.some((block) => !Number.isSafeInteger(block) || block! < 0)) {
      throw new Error('Missing block position for public event proof');
    }
    const lower = Math.min(...(blocks as number[]));
    const upper = Math.max(...(blocks as number[]));
    let firstBlock = lower;
    for (const event of chain.events) {
      const message = event.parsedData;
      if (message['@context'] !== 'register_msg.json') continue;
      if (
        !Number.isSafeInteger(message.blockNumber) ||
        message.blockNumber < 0 ||
        message.blockNumber > upper
      ) {
        throw new Error('Signed register event has an invalid block position');
      }
      firstBlock = Math.min(firstBlock, message.blockNumber);
    }

    const events: IndexedPublicEvent[] = [];
    const toBlock = BigInt(upper);
    for (let cursor = BigInt(firstBlock); cursor <= toBlock; ) {
      const window = cursor + 9_999n;
      const endBlock = window < toBlock ? window : toBlock;
      const logs = await this.publicClient.getLogs({
        address: this.anchorContractAddress,
        event: PUBLIC_EVENT_ABI,
        args: { subjectId },
        strict: true,
        fromBlock: cursor,
        toBlock: endBlock,
      });
      for (const log of logs) {
        if (
          log.removed ||
          !log.transactionHash ||
          log.blockNumber == null ||
          log.blockNumber < cursor ||
          log.blockNumber > endBlock ||
          log.transactionIndex == null ||
          log.logIndex == null ||
          log.args.subjectId?.toLowerCase() !== subjectId.toLowerCase() ||
          !log.args.source ||
          !log.args.eventType ||
          log.args.data === undefined
        ) {
          throw new Error(`Malformed authoritative public event for Ownable ${chain.id}`);
        }
        events.push({
          source: log.args.source,
          eventType: log.args.eventType,
          data: log.args.data,
          blockNumber: Number(log.blockNumber),
          transactionHash: log.transactionHash.toLowerCase(),
          transactionIndex: log.transactionIndex,
          logIndex: log.logIndex,
          timestamp: Number(log.args.timestamp),
        });
      }
      cursor = endBlock + 1n;
    }
    return events;
  }

  async verifyAnchors(...anchors: any[]): Promise<AnchorValidationResult> {
    return this.validateAnchors(...anchors);
  }
}
