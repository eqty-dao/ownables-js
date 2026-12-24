import type { EventChain } from 'eqty-core';
import type OwnableService from './Ownable.service.js';
import type EventChainService from './EventChain.service.js';
import type { StateStore, LogProgress, PackageAssetIO } from '../interfaces/core.js';
import type { TypedPackage } from '../types/TypedPackage.js';
import type { NftInput, TypedOwnableInfo } from '../types/TypedOwnableInfo.js';
import {
  nftInfo,
  nftTokenId,
  validateNft,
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
      packages?: Pick<PackageAssetIO, 'getAssetAsText'>;
      publish(content: Uint8Array, filename: string, ownableId: string): Promise<void>;
    }
  ) {}
  private async packageAbi(pkg: TypedPackage) {
    const declaration = parseNftContractActions(pkg.contractActions);
    if (!declaration.abi) return undefined;
    if (!this.deps.packages) throw new Error('Package ABI reader is unavailable');
    const abi: unknown = JSON.parse(
      await this.deps.packages.getAssetAsText(pkg.cid, declaration.abi)
    );
    if (!Array.isArray(abi)) throw new Error('Invalid package contract ABI');
    return abi as readonly unknown[];
  }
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
  private async saveVerification(
    chain: EventChain,
    nft: NftInput,
    issuer: string,
    proof: { deploymentBlock: string }
  ) {
    const store = 'nft-verifications';
    if (!(await this.deps.store.hasStore(store))) await this.deps.store.createStore(store);
    await this.deps.store.set(store, chain.id, {
      network: nft.network,
      address: nft.address.toLowerCase(),
      issuer: issuer.toLowerCase(),
      genesisHash: chain.events[0]!.hash.hex,
      deploymentBlock: proof.deploymentBlock,
    });
  }
  async verifyImport(chain: EventChain): Promise<void> {
    await this.deps.adapter.verifyGenesis(chain);
    const genesis = chain.events[0]!;
    const signed = genesis.parsedData?.nft;
    if (!signed || signed.id !== undefined || !genesis.signerAddress)
      throw new Error('NFT binding differs from signed genesis');
    const nft = validateNft({ ...signed, id: nftTokenId(chain.id) }, chain.id);
    const proof = await this.deps.adapter.verifyCollection(nft, genesis.signerAddress);
    await this.saveVerification(chain, nft, genesis.signerAddress, proof);
  }
  async forge(
    pkg: TypedPackage,
    input: NftInput,
    recipient: string,
    progress?: LogProgress,
    confirm?: NftSendOptions['confirm']
  ) {
    const declaration = parseNftContractActions(pkg.contractActions);
    if (!/^0x[0-9a-f]{40}$/i.test(recipient) || /^0x0{40}$/i.test(recipient))
      throw new Error('Invalid NFT recipient');
    const abi = await this.packageAbi(pkg);
    const issuer = this.deps.adapter.account;
    if (!issuer) throw new Error('NFT forging requires a signing account');
    progress?.('verifyNft');
    const proof = await this.deps.adapter.verifyCollection(input, issuer);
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
    await this.saveVerification(result.chain, nft, issuer, proof);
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
        call: { declaration: declaration.mint, ...(abi ? { abi } : {}) },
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
    return { info, ownership: await this.deps.adapter.ownership(nft) };
  }
  async action(
    chain: EventChain,
    pkg: TypedPackage,
    action: unknown,
    args: unknown,
    confirm?: NftSendOptions['confirm']
  ) {
    const declaration = parseNftContractActions(pkg.contractActions);
    if (
      typeof action !== 'string' ||
      !Object.hasOwn(declaration.actions, action) ||
      args === null ||
      typeof args !== 'object' ||
      Array.isArray(args)
    ) {
      throw new Error('Unsupported NFT action or arguments');
    }
    const abi = await this.packageAbi(pkg);
    const { info, ownership } = await this.state(chain);
    if (
      ownership?.status !== 'minted' ||
      ownership.holder.toLowerCase() !== this.deps.adapter.account?.toLowerCase()
    )
      throw new Error('Only the NFT holder may execute this action');
    const receipt = await this.deps.adapter.execute(
      nftInfo(info, chain.id),
      declaration.actions[action]!,
      args as Record<string, unknown>,
      abi,
      confirm ? { confirm } : undefined
    );
    const replay = await this.deps.ownables.registerPublicEvents(chain, receipt.events);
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
