import type { EventChain } from 'eqty-core';
import { Binary } from 'eqty-core';
import type { NftInput, NftObject, TypedOwnableInfo } from './TypedOwnableInfo.js';
import type { EmittedPublicEventReceipt } from './OwnableRuntime.js';
export interface NftArgument {
  binding?: 'nft.id';
  input?: string;
  type?: string;
  minimum?: number | string;
  maximum?: number | string;
}
export interface NftContractFunction {
  target: 'bound_nft';
  function: string;
  arguments: readonly NftArgument[];
  payable?: boolean;
  payment?: { quote: string; arguments?: readonly NftArgument[] };
  value?: '0';
}
export interface NftContractActions {
  version: 1;
  profile?: string;
  abi?: string;
  actions: Readonly<Record<string, NftContractFunction>>;
  mint: NftContractFunction;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function validArguments(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (argument) =>
        object(argument) &&
        ((argument.binding === 'nft.id' && argument.input === undefined) ||
          (argument.binding === undefined &&
            typeof argument.input === 'string' &&
            /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(argument.input)))
    )
  );
}
function validFunction(value: unknown): boolean {
  if (
    !object(value) ||
    value.target !== 'bound_nft' ||
    typeof value.function !== 'string' ||
    !/^[a-zA-Z_][a-zA-Z0-9_]*\(.*\)$/.test(value.function) ||
    !validArguments(value.arguments)
  )
    return false;
  if (value.payable !== undefined && typeof value.payable !== 'boolean') return false;
  if (value.value !== undefined && value.value !== '0') return false;
  if (value.payment !== undefined) {
    if (
      !object(value.payment) ||
      typeof value.payment.quote !== 'string' ||
      !/^[a-zA-Z_][a-zA-Z0-9_]*\(.*\)$/.test(value.payment.quote) ||
      (value.payment.arguments !== undefined && !validArguments(value.payment.arguments))
    )
      return false;
  }
  return true;
}
export function parseNftContractActions(value: unknown): NftContractActions {
  if (
    !object(value) ||
    value.version !== 1 ||
    !object(value.actions) ||
    !validFunction(value.mint) ||
    !Object.values(value.actions).every(validFunction)
  ) {
    throw new Error('Unsupported NFT contract capabilities');
  }
  if (
    value.abi !== undefined &&
    (typeof value.abi !== 'string' ||
      !/^[a-zA-Z0-9_/-]+\.json$/.test(value.abi) ||
      value.abi.startsWith('/'))
  ) {
    throw new Error('Invalid package ABI path');
  }
  return value as unknown as NftContractActions;
}
export function nftTokenId(ownableId: string): string {
  return BigInt(Binary.fromHex(ownableId).hash().hex).toString();
}
export function validateNft(nft: NftObject, ownableId?: string): NftObject {
  if (
    !/^eip155:[1-9][0-9]*$/.test(nft?.network) ||
    !/^0x[0-9a-f]{40}$/i.test(nft?.address) ||
    typeof nft.id !== 'string' ||
    !/^(0|[1-9][0-9]*)$/.test(nft.id) ||
    BigInt(nft.id) >= 1n << 256n
  )
    throw new Error('Invalid NFT identity');
  if (ownableId && nft.id !== nftTokenId(ownableId))
    throw new Error('NFT ID does not match Ownable subject');
  return { ...nft, address: nft.address.toLowerCase() };
}
export function nftInfo(value: TypedOwnableInfo, ownableId: string): NftObject {
  if (!value.nft || value.owner !== undefined) throw new Error('Expected ownerless NFT info');
  return validateNft(value.nft, ownableId);
}
export type NftOwnership =
  | { status: 'unminted'; blockNumber: string }
  | { status: 'minted'; holder: string; blockNumber: string };
export interface NftTransaction {
  transactionHash: string;
  blockNumber: string;
}
export interface NftConfirmation {
  nft: NftObject;
  method: string;
  kind?: 'mint' | 'action';
  args?: readonly unknown[];
  recipient?: string;
  value: bigint;
  gas: bigint;
}
export interface NftSendOptions {
  kind?: 'mint' | 'action';
  call?: { declaration: NftContractFunction; abi?: readonly unknown[] };
  confirm?(details: NftConfirmation): Promise<void>;
  submitted?(transactionHash: string): Promise<void>;
}
export interface NftChainAdapter {
  readonly account?: string;
  verifyGenesis(chain: EventChain): Promise<void>;
  verifyCollection(input: NftInput, issuer: string): Promise<{ deploymentBlock: string }>;
  ownership(nft: NftObject): Promise<NftOwnership>;
  mint(nft: NftObject, recipient: string, options?: NftSendOptions): Promise<NftTransaction>;
  transfer(nft: NftObject, recipient: string): Promise<NftTransaction>;
  execute(
    nft: NftObject,
    declaration: NftContractFunction,
    inputs: Record<string, unknown>,
    abi?: readonly unknown[],
    options?: NftSendOptions
  ): Promise<NftTransaction & { events: EmittedPublicEventReceipt[] }>;
}
