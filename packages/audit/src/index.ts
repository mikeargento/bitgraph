// Copyright (c) 2025-2026 Argento Computing Inc. Licensed under the MIT License. See LICENSE.

/**
 * @mikeargento/bitgraph-audit
 *
 * Offline audit of BitGraph proof bundles. The operator's database is not
 * the evidence: proofs are portable objects, and this package lets an
 * independent reader ingest a bundle (directory, .tar, or .tar.gz), verify
 * the available evidence through the canonical verify package, and build
 * the indexes that causal reconstruction and reporting run on.
 *
 * Zero runtime network access, by design. Everything verifiable is
 * verified locally; everything else is reported as exactly what it is.
 */

export type {
  AnomalyCode,
  AuditFinding,
  VerificationTier,
  VerificationStatus,
  EmbeddedProofHashStatus,
  ProofVerification,
  ProofSource,
  ObservedProof,
  UnsupportedVersionRecord,
  ArtifactRecord,
  AnchorWitnessFile,
  BundleManifest,
  ManifestReport,
  ContainerKind,
  IngestCounts,
  IngestLimits,
  IngestResult,
  VerifyObservedOptions,
  VerificationSummary,
  MatchedArtifactBytes,
  PartitionKey,
  ChainComponent,
  ChainPartition,
  EpochLinkFields,
  EpochLineageEdge,
  EpochAnchorBound,
  EpochRecord,
  EpochRelationshipResult,
  ReconstructionResult,
  ChainAnomaly,
  UnexplainedPositionsDetail,
  BoundaryEntryPoint,
  DivergenceKind,
  DivergenceParty,
  DivergenceRecord,
  AnomalyReport,
  AttestedMeasurementEvidence,
  AuthorityGroup,
  SignerEpochSpan,
  AuthorityAnalysis,
  AnchorMetadataCorroboration,
  AnchorRecord,
  AnchorIdentification,
  AnchorWitnessOutcome,
  AnchorWitnessAnalysis,
  BoundEvidence,
  SegmentBound,
  TemporalSegmentStatus,
  TemporalSegment,
  AnchorOrderedPair,
  TemporalAnalysis,
  SignedFloorRecord,
  FloorProblem,
  FloorProblemCode,
  FloorHeaderFile,
  AttestationCheck,
  NitroValidationOptions,
  NitroValidationResult,
  ProofAttestationRecord,
  AttestationAnalysis,
  AuditOptions,
  AuditRunMetadata,
  AuditResult,
  ExitFlags,
  AnomalyStage,
  ReportAnomaly,
  ReportProofRecord,
  ReportPartition,
  UnorderedEpochPair,
  ReportEpochRelationships,
  ReportInputSummary,
  ReportSummary,
  AuditJsonReport,
  ExportFile,
  ExportClaimRecord,
  ExportOwnClaim,
  ExportTimes,
  ExportCoveredFile,
  ExportRun,
  ExportCheck,
  ExportAnalysis,
} from "./types.js";

export { ingestBundle, ingestEntries, streamMatchedArtifacts, streamArtifactsByHash, DEFAULT_INGEST_LIMITS } from "./ingest.js";
export type { BundleEntrySource } from "./ingest.js";

export { verifyObservedProofs } from "./verify-tiers.js";

export { reconstructChains } from "./reconstruct.js";

export { classifyAnomalies } from "./anomalies.js";

export { analyzeAuthorities } from "./authority.js";

export { identifyAnchors } from "./anchors.js";

export { verifyAnchorWitnesses, verifyAnchorWitness } from "./witness.js";

export { deriveTemporalBounds } from "./temporal.js";
// Base floors (enclave v10): the floor each proof signs, read through signedFloorOf.
export { readSignedFloors } from "./floors.js";
export type { FloorEvidence, FloorReading } from "./floors.js";
export { FLOOR_HEADER_VERSION } from "./ingest.js";
export { verifyCeilings, BITGRAPH_CEILING_WRITER, BASE_MAINNET_CHAIN_ID } from "./ceilings.js";
export type { CeilingAuditOptions } from "./ceilings.js";

// Exports (bitgraph-export/1): each checked with verifyExport, once per file in the bundle it covers.
export { verifyExports, exportRunClaims, DEFAULT_AS_GIVEN_LEAF_BUDGET } from "./exports.js";
export type { ExportAuditOptions } from "./exports.js";

// The blob layer of a ceiling's settlement on Ethereum (bitgraph-settlement/1): KZG, frames, channel, batches, the ceiling transaction.
export { verifySettlementBlobs, decodeOpBlob, parseFrames, decompressChannel, decodeBatches, decodeSpanBatch, BASE_MAINNET_ROLLUP, BLOB_BYTES, MAX_BLOB_DATA_BYTES } from "./settlement-blobs.js";
export type { SettlementBlobsResult, SettlementBlobsCheck, SettlementBlobsOptions, SettlementLocated, ChannelFrame, DecodedBatch, BatchTx } from "./settlement-blobs.js";

export { validateAttestations, validateNitroAttestationDocument } from "./attestation.js";

export { runAudit, auditIngest, computeExitFlags, auditToolVersion, AUDIT_VERSION } from "./audit.js";
export type { AuditIngestOptions } from "./audit.js";

export { buildJsonReport } from "./report-json.js";

export { buildMarkdownReport } from "./report-md.js";

export { AWS_NITRO_ROOT_CA_PEM } from "./aws-nitro-root-ca.js";

export { computeContentsHashB64, computeEntryDigest } from "./contents-hash.js";
export type { ContentsHashEntry } from "./contents-hash.js";

export { buildBundleArchive } from "./export.js";
export type {
  BundleArchiveInput,
  BundleArchiveProofEntry,
  BundleArchiveWitnessEntry,
  BundleArchiveArtifactFile,
} from "./export.js";

/* Hourly publication on Base (bitgraph-hour/1, bitgraph-publication/1): the formats and the offline check. */
export {
  PUBLICATION_METADATA_KEY, HOUR_RECORD_FORMAT, FLOOR_NOTE_FORMAT, HOUR_MAGIC,
  encodeHourCalldata, decodeHourCalldata, hourLink, hourLeaf, hourTree,
  floorNoteText, parseFloorNote, floorNoteDigestB64, publicationOf, publishedChainHash,
  checkPublication, verifyPublication, checkHourChain, toHex as publicationHex,
} from "./publication.js";
export type {
  HourWrite, HourTree, FloorNote, WriteEvidence, PublicationFloor, PublicationBlock,
  PublicationCheck, PublicationCheckOptions, PublicationVerifyOptions, HourRecord, HourChainCheck,
} from "./publication.js";

/* Epoch genesis on Base (bitgraph-genesis/1, bitgraph-publication/2): one write at the start of each epoch, and the offline check. */
export {
  GENESIS_FORMAT, EPOCH_PUBLICATION_KEY,
  genesisNoteText, parseGenesisNote, genesisNoteDigestB64,
  encodeGenesisCalldata, decodeGenesisCalldata, genesisLink,
  checkGenesis, verifyGenesis, epochPublicationOf, checkEpochPublication, verifyEpochPublication, checkGenesisChain,
} from "./genesis.js";
export type {
  GenesisNote, GenesisWrite, GenesisCheck, GenesisEvidence, EpochPublicationBlock, EpochPublicationCheck,
  EpochPublicationOptions, EpochPublicationVerifyOptions, GenesisRecord, GenesisChainCheck,
} from "./genesis.js";
export { TOT_FORMAT, TOT_FORMAT_V2, TOT_V1_MEASUREMENTS, TOT_V2_MEASUREMENTS, TOT_MEASUREMENTS, totFormProblem, verifyTotReceipt, checkTotFloor, checkSpentOnce } from "./tot.js";
export type { TotVerdict, SpentTwice, SpentTwiceCode } from "./tot.js";
