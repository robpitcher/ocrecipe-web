import type { Readable } from "node:stream";
import type {
  AuthenticatedUser,
  DeletedRecipeServer,
  DraftOcr,
  OcrReviewWarnings,
  PublishedRecipeServer,
  RecipeEditableContent,
  RecipeProposalProvenance,
  ServerImageMetadata
} from "@ocrecipe/shared";
import type {
  RecipeRepository,
  RecipeRepositorySnapshot
} from "./repositories/recipe-repository.js";
import type { RecipeSearchIndexRepository } from "./repositories/recipe-search-index-repository.js";
import type { PublishIdempotencyStore } from "./services/publish-idempotency.js";

export interface RecipeImageUpload {
  readonly bytes: Uint8Array;
  readonly declaredContentType: string;
}

export interface RecipeImageContent {
  readonly byteLength: number;
  readonly contentType: string;
  readonly stream: Readable;
}

export interface RecipeImageReplacementOptions<TResult> {
  readonly commit: (
    image: ServerImageMetadata
  ) => Promise<TResult>;
  readonly input: RecipeImageUpload;
  readonly previousImage?: ServerImageMetadata;
}

export interface RecipeImageReplacementResult<TResult> {
  readonly image: ServerImageMetadata;
  readonly result: TResult;
}

export interface RecipeImageService {
  putNew(input: RecipeImageUpload): Promise<ServerImageMetadata>;

  read(
    blobName: string,
    maximumBytes: number
  ): Promise<RecipeImageContent | null>;

  remove(blobName: string): Promise<boolean>;

  replace<TResult>(
    options: RecipeImageReplacementOptions<TResult>
  ): Promise<RecipeImageReplacementResult<TResult>>;
}

export interface RecipeProposalService {
  analyze(input: RecipeImageUpload): Promise<DraftOcr>;
}

export interface RecipeProposalParseInput {
  readonly abortSignal: AbortSignal;
  readonly bytes: Uint8Array;
  readonly declaredContentType: string;
}

export type RecipeProposalParseResult =
  | {
      readonly kind: "succeeded";
      readonly proposal: RecipeEditableContent;
      readonly provenance: RecipeProposalProvenance;
      readonly reviewWarnings?: OcrReviewWarnings;
    }
  | {
      readonly kind: "fallback";
      readonly provenance: Extract<
        RecipeProposalProvenance,
        { readonly status: "fallback" }
      >;
    };

export interface RecipeProposalParser {
  readonly deployment: string;

  parse(input: RecipeProposalParseInput): Promise<RecipeProposalParseResult>;
}

export type RecipeSearchSyncOutcome =
  | "synced"
  | "saved-but-indexing-pending"
  | "saved-but-cleanup-pending"
  | "saved-but-search-cleanup-failed";

export interface RecipeSearchSyncResult<
  TRecipe extends PublishedRecipeServer | DeletedRecipeServer
> {
  readonly outcome: RecipeSearchSyncOutcome;
  readonly snapshot: RecipeRepositorySnapshot<TRecipe>;
}

export interface RecipeSearchSyncPort {
  upsertPublished(
    user: AuthenticatedUser,
    snapshot: RecipeRepositorySnapshot<PublishedRecipeServer>
  ): Promise<RecipeSearchSyncResult<PublishedRecipeServer>> |
    RecipeSearchSyncResult<PublishedRecipeServer>;

  deletePublished(
    user: AuthenticatedUser,
    snapshot: RecipeRepositorySnapshot<DeletedRecipeServer>
  ): Promise<RecipeSearchSyncResult<DeletedRecipeServer>> |
    RecipeSearchSyncResult<DeletedRecipeServer>;
}

export const noopRecipeSearchSyncPort: RecipeSearchSyncPort =
  Object.freeze({
    upsertPublished(
      _user: AuthenticatedUser,
      snapshot: RecipeRepositorySnapshot<PublishedRecipeServer>
    ): RecipeSearchSyncResult<PublishedRecipeServer> {
      return {
        outcome:
          snapshot.recipe.searchSync.status === "cleanupFailed"
            ? "saved-but-search-cleanup-failed"
            : "saved-but-indexing-pending",
        snapshot
      };
    },
    deletePublished(
      _user: AuthenticatedUser,
      snapshot: RecipeRepositorySnapshot<DeletedRecipeServer>
    ): RecipeSearchSyncResult<DeletedRecipeServer> {
      return {
        outcome:
          snapshot.recipe.searchSync.status === "cleanupFailed"
            ? "saved-but-search-cleanup-failed"
            : snapshot.recipe.searchSync.status === "synced"
              ? "synced"
              : "saved-but-cleanup-pending",
        snapshot
      };
    }
  });

export interface AppDependencies {
  readonly imageService?: RecipeImageService;
  readonly proposalService?: RecipeProposalService;
  readonly publishIdempotencyStore?: PublishIdempotencyStore;
  readonly recipeRepository?: RecipeRepository;
  readonly searchIndexRepository?: RecipeSearchIndexRepository;
  readonly searchSyncPort?: RecipeSearchSyncPort;
}
