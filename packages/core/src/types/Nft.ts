import type { EventChain } from 'eqty-core';
import { Binary } from 'eqty-core';
import type { NftInput, NftObject, TypedOwnableInfo } from './TypedOwnableInfo.js';
import type { EmittedPublicEventReceipt } from './OwnableRuntime.js';
export const NFT_MOOD_PROFILE = {
  version: 1,
  profile: 'erc721-mood-v1',
  actions: {
    set_mood: {
      target: 'bound_nft',
      function: 'setMood(uint256,uint8)',
      arguments: [{ binding: 'nft.id' }, { input: 'mood', type: 'uint8', minimum: 0, maximum: 4 }],
      payment: { quote: 'quoteRequest()' },
    },
  },
  mint: {
    target: 'bound_nft',
    function: 'mint(address,uint256)',
    arguments: [{ input: 'recipient', type: 'address' }, { binding: 'nft.id' }],
    value: '0',
  },
} as const;
export type NftContractActions = typeof NFT_MOOD_PROFILE;
const canonical = (value: any): string =>
  JSON.stringify(
    value && typeof value === 'object'
      ? Array.isArray(value)
        ? value.map((v) => JSON.parse(canonical(v)))
        : Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((k) => [k, JSON.parse(canonical(value[k]))])
          )
      : value
  );
export function parseNftContractActions(value: unknown): NftContractActions {
  if (canonical(value) !== canonical(NFT_MOOD_PROFILE))
    throw new Error('Unsupported NFT contract capabilities');
  return NFT_MOOD_PROFILE;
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
  method: 'mint' | 'setMood';
  recipient?: string;
  mood?: number;
  value: bigint;
  gas: bigint;
}
export interface NftSendOptions {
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
  setMood(
    nft: NftObject,
    mood: number,
    options?: NftSendOptions
  ): Promise<NftTransaction & { event: EmittedPublicEventReceipt }>;
}
