import type { EventChain } from 'eqty-core';
import {
  decodeEventLog,
  encodeFunctionData,
  toFunctionSignature,
  getAddress,
  getContractAddress,
  keccak256,
  parseAbi,
  recoverTransactionAddress,
  serializeTransaction,
  zeroAddress,
  verifyTypedData,
} from 'viem';
import type { Abi, AbiFunction, AbiParameter, PublicClient, WalletClient, Hash } from 'viem';
import {
  validateNft,
  type NftChainAdapter,
  type NftContractFunction,
  type NftArgument,
  type NftSendOptions,
  type NftInput,
  type NftObject,
  type EmittedPublicEventReceipt,
} from '@ownables/core';

const abi = parseAbi([
  'function supportsInterface(bytes4) view returns (bool)',
  'function ownerOf(uint256) view returns (address)',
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
      verifyTypedData({
        address: getAddress(address),
        domain: { ...domain, chainId: chain.networkId },
        types,
        message,
        signature: signature as Hash,
        primaryType: 'Event',
      })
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
    options?: NftSendOptions,
    callAbi: Abi = abi
  ) {
    await this.chain(nft);
    if (!this.wallet || !this.account) throw new Error('NFT operation requires a wallet');
    if (!(await this.wallet.getAddresses()).some((address) => same(address, this.account!)))
      throw new Error('Signing account changed');
    if ((await this.wallet.getChainId()) !== (await this.client.getChainId()))
      throw new Error('Signing network changed');
    const { request } = await this.client.simulateContract({
      address: getAddress(nft.address),
      abi: callAbi,
      functionName,
      args,
      account: getAddress(this.account),
      value,
    } as any);
    if (options?.confirm) {
      const gas = await this.client.estimateContractGas(request as any);
      await options.confirm({
        nft,
        method: functionName,
        args,
        value,
        gas,
        kind: options.kind ?? 'action',
      });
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
    if (receipt.status !== 'success' || !same(receipt.transactionHash, hash))
      throw new Error('NFT transaction failed verification');
    const direct = receipt.to && same(receipt.to, nft.address) && same(receipt.from, this.account);
    if (!direct) {
      // A delegated account can execute the requested call through a relayer.
      // The wallet supplies the transaction hash; mint/transfer effects are checked separately.
      const accountCode = await this.client.getCode({
        address: getAddress(this.account),
        blockNumber: receipt.blockNumber,
      });
      if (!accountCode || !/^0xef0100[0-9a-f]{40}$/i.test(accountCode))
        throw new Error('NFT transaction failed verification');
    }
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
    if (!options?.call) throw new Error('Package mint declaration is required');
    const result = await this.execute(
      nft,
      options.call.declaration,
      { recipient },
      options.call.abi,
      { ...options, kind: 'mint' }
    );
    const receipt = await this.client.getTransactionReceipt({
      hash: result.transactionHash as Hash,
    });
    this.verifyTransfer(receipt.logs, nft, zeroAddress, recipient);
    const owner = await this.ownershipAt(nft, receipt.blockNumber);
    if (owner.status !== 'minted' || !same(owner.holder, recipient))
      throw new Error('Mint recipient verification failed');
    return { transactionHash: result.transactionHash, blockNumber: result.blockNumber };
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
  private contractFunction(contractAbi: Abi, signature: string): AbiFunction {
    const matches = contractAbi.filter(
      (item): item is AbiFunction =>
        item.type === 'function' && toFunctionSignature(item) === signature
    );
    if (matches.length !== 1)
      throw new Error(`Function ${signature} is missing or ambiguous in the package ABI`);
    return matches[0]!;
  }

  private argumentValue(parameter: AbiParameter, value: unknown): unknown {
    const array = parameter.type.match(/^(.*)\[([0-9]*)\]$/);
    if (array) {
      if (!Array.isArray(value) || (array[2] && value.length !== Number(array[2])))
        throw new Error('Invalid array argument');
      return value.map((entry) =>
        this.argumentValue({ ...parameter, type: array[1]! } as AbiParameter, entry)
      );
    }
    if (parameter.type === 'tuple') {
      const components = (parameter as AbiParameter & { components: readonly AbiParameter[] })
        .components;
      if (!value || typeof value !== 'object') throw new Error('Invalid tuple argument');
      return components.map((component, index) =>
        this.argumentValue(
          component,
          Array.isArray(value)
            ? value[index]
            : (value as Record<string, unknown>)[component.name ?? '']
        )
      );
    }
    if (/^u?int[0-9]*$/.test(parameter.type)) {
      if (typeof value === 'number' && !Number.isSafeInteger(value))
        throw new Error('Integer arguments must be exact');
      if (
        !['string', 'number', 'bigint'].includes(typeof value) ||
        !/^-?[0-9]+$/.test(String(value))
      )
        throw new Error('Invalid integer argument');
      const integer = BigInt(value as string | number | bigint);
      const bits = Number(parameter.type.match(/[0-9]+/)?.[0] ?? 256);
      const unsigned = parameter.type.startsWith('u');
      const min = unsigned ? 0n : -(1n << BigInt(bits - 1));
      const max = unsigned ? (1n << BigInt(bits)) - 1n : (1n << BigInt(bits - 1)) - 1n;
      if (integer < min || integer > max)
        throw new Error('Integer argument is outside its ABI range');
      return bits <= 48 ? Number(integer) : integer;
    }
    return value;
  }

  private callArguments(
    fn: AbiFunction,
    declarations: readonly NftArgument[],
    nft: NftObject,
    inputs: Record<string, unknown>
  ) {
    if (fn.inputs.length !== declarations.length)
      throw new Error('Argument declaration does not match package ABI');
    return declarations.map((declaration, index) => {
      const parameter = fn.inputs[index]!;
      if (declaration.type && declaration.type !== parameter.type)
        throw new Error('Argument type differs from package ABI');
      const raw = declaration.binding === 'nft.id' ? nft.id : inputs[declaration.input!];
      const value = this.argumentValue(parameter, raw);
      if (
        declaration.minimum !== undefined &&
        BigInt(value as number | bigint | string) < BigInt(declaration.minimum)
      )
        throw new Error('Argument is below its declared minimum');
      if (
        declaration.maximum !== undefined &&
        BigInt(value as number | bigint | string) > BigInt(declaration.maximum)
      )
        throw new Error('Argument is above its declared maximum');
      return value;
    });
  }

  async execute(
    nft: NftObject,
    declaration: NftContractFunction,
    inputs: Record<string, unknown>,
    contractAbi?: readonly unknown[],
    options?: NftSendOptions
  ) {
    await this.chain(nft);
    if (!this.account || !this.wallet) throw new Error('NFT operation requires a wallet');
    if (declaration.target !== 'bound_nft')
      throw new Error('NFT calls must target the bound collection');
    const allowed = new Set(
      [...declaration.arguments, ...(declaration.payment?.arguments ?? [])].flatMap((argument) =>
        argument.input ? [argument.input] : []
      )
    );
    if (
      Object.keys(inputs).length !== allowed.size ||
      Object.keys(inputs).some((key) => !allowed.has(key))
    )
      throw new Error('Unsupported NFT action arguments');
    // Older packages carry human-readable function signatures in their declarations.
    const suppliedAbi = contractAbi as Abi | undefined;
    const signatures: string[] = [
      `function ${declaration.function}${declaration.payable || declaration.payment ? ' payable' : ''}`,
      ...(declaration.payment
        ? [`function ${declaration.payment.quote} view returns (uint256)`]
        : []),
    ];
    const callAbi = suppliedAbi ?? parseAbi(signatures);
    const fn = this.contractFunction(callAbi, declaration.function);
    if (
      declaration.payable !== undefined &&
      declaration.payable !== (fn.stateMutability === 'payable')
    )
      throw new Error('Payable declaration differs from package ABI');
    const args = this.callArguments(fn, declaration.arguments, nft, inputs);
    // Encoding also validates ABI values such as addresses, bytes and booleans.
    encodeFunctionData({ abi: [fn], functionName: fn.name, args });
    const quoteName = `quote${fn.name.charAt(0).toUpperCase()}${fn.name.slice(1)}`;
    const hasQuote =
      fn.stateMutability === 'payable' &&
      callAbi.some((item) => item.type === 'function' && item.name === quoteName);
    const payment = hasQuote
      ? {
          quote: toFunctionSignature({ ...fn, name: quoteName }),
          arguments: declaration.arguments,
        }
      : declaration.payment;
    let value = 0n;
    if (payment) {
      if (fn.stateMutability !== 'payable')
        throw new Error('A quoted payment requires a payable function');
      const quote = this.contractFunction(callAbi, payment.quote);
      if (
        !['view', 'pure'].includes(quote.stateMutability) ||
        quote.outputs.length !== 1 ||
        quote.outputs[0]!.type !== 'uint256'
      )
        throw new Error('Quote must return one uint256 from a view or pure function');
      const quoteArgs = this.callArguments(
        quote,
        payment.arguments ?? (quote.inputs.length ? declaration.arguments : []),
        nft,
        inputs
      );
      value = (await this.client.readContract({
        address: getAddress(nft.address),
        account: getAddress(this.account!),
        abi: [quote],
        functionName: quote.name,
        args: quoteArgs,
      } as any)) as bigint;
      if (typeof value !== 'bigint' || value < 0n) throw new Error('Invalid NFT payment quote');
    }
    const tx = await this.send(nft, fn.name, args, value, options, [fn]);
    const events: EmittedPublicEventReceipt[] = [];
    for (const log of tx.receipt.logs) {
      if (!same(log.address, this.anchorAddress)) continue;
      try {
        const event = decodeEventLog({ abi, ...log }) as any;
        if (
          event.eventName !== 'PublicEvent' ||
          !same(event.args.source, nft.address) ||
          BigInt(event.args.subjectId) !== BigInt(nft.id)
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
    return { transactionHash: tx.transactionHash, blockNumber: tx.blockNumber, events };
  }
}
