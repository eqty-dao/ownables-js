import type { EventChain } from 'eqty-core';
import type OwnableService from './Ownable.service.js';
import type EventChainService from './EventChain.service.js';
import type { StateStore, LogProgress } from '../interfaces/core.js';
import type { TypedPackage } from '../types/TypedPackage.js';
import type { NftInput, TypedOwnableInfo } from '../types/TypedOwnableInfo.js';
import {
  nftInfo,
  parseNftContractActions,
  type NftChainAdapter,
  type NftSendOptions,
} from '../types/Nft.js';
export class NftFlowService {
  constructor(
    private readonly deps: {
      ownables: OwnableService;
      eventChains: EventChainService;
      store: StateStore;
      adapter: NftChainAdapter;
      publish(content: Uint8Array, filename: string, ownableId: string): Promise<void>;
    }
  ) {}
  async info(chain: EventChain): Promise<TypedOwnableInfo> {
    const state = await this.deps.eventChains.getStateDump(chain.id, chain.state.hex);
    if (!state) throw new Error('Missing Ownable state');
    return this.deps.ownables.rpc(chain.id).query({ get_info: {} }, state);
  }
  private async checkpoint(id: string, value: Record<string, unknown>) {
    if (!(await this.deps.store.hasStore('nft-forge')))
      await this.deps.store.createStore('nft-forge');
    await this.deps.store.set('nft-forge', id, {
      ...(await this.deps.store.get('nft-forge', id)),
      ...value,
    });
  }
  async forge(
    pkg: TypedPackage,
    input: NftInput,
    recipient: string,
    progress?: LogProgress,
    confirm?: NftSendOptions['confirm']
  ) {
    parseNftContractActions(pkg.contractActions);
    if (!/^0x[0-9a-f]{40}$/i.test(recipient) || /^0x0{40}$/i.test(recipient))
      throw new Error('Invalid NFT recipient');
    const issuer = this.deps.adapter.account;
    if (!issuer) throw new Error('NFT forging requires a signing account');
    progress?.('verifyNft');
    await this.deps.adapter.verifyCollection(input, issuer);
    const result = await this.deps.ownables.create(pkg, progress, { nft: input });
    await this.deps.ownables.init(result.chain, pkg.cid, pkg.uniqueMessageHash);
    const info = await this.info(result.chain);
    const nft = nftInfo(info, result.chain.id);
    if (
      info.issuer.toLowerCase() !== issuer.toLowerCase() ||
      nft.network !== input.network ||
      nft.address !== input.address.toLowerCase()
    )
      throw new Error('Forged NFT binding differs from the signed request');
    await this.checkpoint(result.chain.id, {
      stage: 'forged',
      anchorTransactionHash: result.txHash,
      recipient,
      nft,
      packageCid: pkg.cid,
    });
    progress?.('hubUpload');
    const archive = await this.deps.ownables.zip(result.chain);
    await this.deps.publish(
      await archive.generateAsync({ type: 'uint8array' }),
      `${result.chain.id}.zip`,
      result.chain.id
    );
    await this.checkpoint(result.chain.id, { stage: 'published' });
    progress?.('mintNft');
    const ownership = await this.deps.adapter.ownership(nft);
    if (ownership.status === 'unminted') {
      const tx = await this.deps.adapter.mint(nft, recipient, {
        ...(confirm ? { confirm } : {}),
        submitted: (transactionHash) =>
          this.checkpoint(result.chain.id, { stage: 'mint-submitted', transactionHash }),
      });
      await this.checkpoint(result.chain.id, { ...tx, stage: 'minted' });
    } else await this.checkpoint(result.chain.id, { stage: 'minted', holder: ownership.holder });
    return result;
  }
  private binding(chain: EventChain, info: TypedOwnableInfo) {
    const nft = nftInfo(info, chain.id);
    const event = chain.events[0];
    const signed = event?.parsedData?.nft;
    if (
      !signed ||
      signed.id !== undefined ||
      signed.network !== nft.network ||
      signed.address?.toLowerCase() !== nft.address ||
      event.signerAddress?.toLowerCase() !== info.issuer.toLowerCase()
    )
      throw new Error('NFT binding differs from signed genesis');
    return nft;
  }

  async state(chain: EventChain) {
    const info = await this.info(chain);
    if (!info.nft) return { info, ownership: undefined };
    const nft = this.binding(chain, info);
    await this.deps.adapter.verifyGenesis(chain);
    await this.deps.adapter.verifyCollection(nft, info.issuer);
    return { info, ownership: await this.deps.adapter.ownership(nft) };
  }
  async action(
    chain: EventChain,
    pkg: TypedPackage,
    action: unknown,
    args: unknown,
    confirm?: NftSendOptions['confirm']
  ) {
    const mood =
      typeof args === 'object' && args !== null && 'mood' in args ? args.mood : undefined;
    parseNftContractActions(pkg.contractActions);
    if (
      action !== 'set_mood' ||
      !args ||
      Object.keys(args).join() !== 'mood' ||
      typeof mood !== 'number' ||
      !Number.isInteger(mood) ||
      mood < 0 ||
      mood > 4
    )
      throw new Error('Unsupported NFT action or arguments');
    const { info, ownership } = await this.state(chain);
    if (
      ownership?.status !== 'minted' ||
      ownership.holder.toLowerCase() !== this.deps.adapter.account?.toLowerCase()
    )
      throw new Error('Only the NFT holder may execute this action');
    const receipt = await this.deps.adapter.setMood(
      nftInfo(info, chain.id),
      mood,
      confirm ? { confirm } : undefined
    );
    const replay = await this.deps.ownables.registerPublicEvent(chain, receipt.event);
    return { ...receipt, replay };
  }
  async transfer(chain: EventChain, recipient: string) {
    const { info, ownership } = await this.state(chain);
    if (
      ownership?.status !== 'minted' ||
      ownership.holder.toLowerCase() !== this.deps.adapter.account?.toLowerCase()
    )
      throw new Error('Only the NFT holder may transfer');
    return this.deps.adapter.transfer(nftInfo(info, chain.id), recipient);
  }
}
