use std::{env, error::Error, fs, path::PathBuf};

use atproto_identity::key::identify_key;
use atproto_repo::{
    CarBlock, CarError, CarReader, MemoryRepository, RecordPath, RepoConfig, RepoError,
    verify_complete_tree,
};

const DID: &str = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
const OTHER_DID: &str = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
const COLLECTION: &str = "app.bsky.feed.post";
const RKEY: &str = "3jui7kd2z2y2e";

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
    let output_dir = PathBuf::from(env::args_os().nth(1).ok_or("Pass the fixture directory")?);
    let public_key = identify_key(fs::read_to_string(output_dir.join("signing-key.txt"))?.trim())?;
    let wrong_key = identify_key(fs::read_to_string(output_dir.join("wrong-key.txt"))?.trim())?;

    let archive = fs::read(output_dir.join("post.car"))?;
    let repo =
        MemoryRepository::from_car_verified(&archive[..], RepoConfig::default(), &public_key, DID)
            .await?;
    let verified = repo
        .signature_verification()
        .ok_or("Missing verification result")?;
    assert_eq!(verified.signer_did, DID);
    assert_eq!(repo.commit().version, 3);

    let (root, blocks) = car_blocks(&archive).await?;
    verify_complete_tree(repo.commit().data, &blocks)?;
    assert_eq!(repo.record_count().await?, 1);

    let path = RecordPath::parse(COLLECTION, RKEY)?;
    let record = repo.get_record(&path).await?.ok_or("Post missing")?;
    let cid = repo
        .get_record_cid(&path)
        .await?
        .ok_or("Post CID missing")?;
    let text = record["text"].as_str().ok_or("Post text missing")?;
    assert_eq!(record["$type"].as_str(), Some(COLLECTION));
    assert_eq!(text, "A signed post for the repository spike.");
    assert_eq!(
        record["createdAt"].as_str(),
        Some("2026-12-17T00:00:00.000Z")
    );
    println!(
        "Verified CAR v1 with {} blocks and a complete tree",
        blocks.len()
    );
    println!(
        "Commit v{} {} ({})",
        repo.commit().version,
        root,
        repo.rev()
    );
    println!("Tree {}", repo.commit().data);
    println!("Record at://{DID}/{COLLECTION}/{RKEY} ({cid}): {text}");

    let result =
        MemoryRepository::from_car_verified(&archive[..], RepoConfig::default(), &wrong_key, DID)
            .await;
    assert!(matches!(result, Err(RepoError::InvalidSignature)));
    println!("Wrong key rejected: invalid commit signature");

    let result = MemoryRepository::from_car_verified(
        &archive[..],
        RepoConfig::default(),
        &public_key,
        OTHER_DID,
    )
    .await;
    assert!(matches!(result, Err(RepoError::UnexpectedDid { .. })));
    println!("Wrong DID rejected: unexpected repository identity");

    let corrupt = fs::read(output_dir.join("altered-record.car"))?;
    let result =
        MemoryRepository::from_car_verified(&corrupt[..], RepoConfig::default(), &public_key, DID)
            .await;
    assert!(matches!(
        result,
        Err(RepoError::Car(CarError::CidMismatch { .. }))
    ));
    println!("Altered record rejected: block CID mismatch");

    let incomplete = fs::read(output_dir.join("missing-record.car"))?;
    let partial = MemoryRepository::from_car_verified(
        &incomplete[..],
        RepoConfig::default(),
        &public_key,
        DID,
    )
    .await?;
    assert!(matches!(
        partial.get_record(&path).await,
        Err(RepoError::RecordBlockMissing { .. })
    ));
    let (_, missing_blocks) = car_blocks(&incomplete).await?;
    assert!(matches!(
        verify_complete_tree(partial.commit().data, &missing_blocks),
        Err(RepoError::InvalidCommit { .. })
    ));
    println!(
        "Missing record rejected by completeness and record reads, while signature still verifies"
    );

    Ok(())
}

async fn car_blocks(bytes: &[u8]) -> Result<(String, Vec<CarBlock>), Box<dyn Error>> {
    let mut car = CarReader::new(bytes).await?;
    let root = car.root().ok_or("Missing CAR root")?.to_string();
    let mut blocks = Vec::new();
    while let Some(block) = car.next_block().await? {
        blocks.push(block);
    }
    Ok((root, blocks))
}
