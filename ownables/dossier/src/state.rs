use cw_storage_plus::Item;
use ownable_std::{Attachment, Metadata, NFT, OwnableInfo};

pub const OWNABLE_INFO: Item<OwnableInfo> = Item::new("ownable_info");
pub const METADATA: Item<Metadata> = Item::new("metadata");
pub const NFT_ITEM: Item<NFT> = Item::new("nft");
pub const CLOSED: Item<bool> = Item::new("is_closed");
pub const ATTACHMENTS: Item<Vec<Attachment>> = Item::new("attachments");
pub const PACKAGE_CID: Item<String> = Item::new("package_cid");
pub const NETWORK_ID: Item<u32> = Item::new("network_id");

// NFT-mode issuer is independent of ERC-721 ownership.
pub const NFT_ISSUER: Item<cosmwasm_std::Addr> = Item::new("nft_issuer");
