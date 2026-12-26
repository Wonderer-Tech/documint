import { INCREMENTAL_DOCUMENTATION_CACHE_FILE } from "./services/incrementalDocumentation";
import * as vscode from "vscode";
import { getDocuMintConfiguration, affectsDocuMintConfiguration } from "./config/configuration";
import { SidebarProvider } from "./views/sidebarProvider";
import { SecretStorageManager } from "./config/secretStorage";
import {
  DocGeneratorService,
  GeneratedOutputPaths,
} from "./services/docGenerator";
import { LocalDocumentationGenerator } from "./services/localDocumentationGenerator";
import { LOCAL_DOCUMENTATION_CACHE_FILE } from "./services/localDocumentationCache";
import { sanitizeGeneratedOutputs } from "./services/outputSanitizer";
import {
  commitGenerationCacheCompatibility,
  prepareGenerationCacheCompatibility,
} from "./services/generationCachePolicy";
import { generationRunContext } from "./services/generationRunContext";
import { normalizeGenerationMode } from "./services/generationMode";
import { normalizeMindMapMode } from "./services/mindMapPolicy";
import { normalizeDocumentationDepth } from "./services/generationDepth";
import { ReviewPromptService } from "./services/reviewPromptService";
import { ProviderFactory } from "./providers/providerFactory";
import { resolveProviderSelection } from "./providers/providerSelection";
import { evaluateCustomEndpoint } from "./providers/customEndpointPolicy";
import { localPresetModelRequiredMessage } from "./providers/localProviderPolicy";
import { setWorkspaceScannerRunTargets } from "./scanner/workspaceScanner";
import {
  getDefaultTargetLanguages,
  getTargetExtensions,
} from "./scanner/scannerPolicy";
import { DocumentationError } from "./types";
import { DOCUMINT_OUTPUT_DIRECTORY, LEGACY_DOCUMINT_OUTPUT_DIRECTORY } from "./outputDirectory";

const SOURCE_FILE_PICKER_EXTENSIONS = getTargetExtensions(
  getDefaultTargetLanguages(),
);

interface GenerationCommandPayload {
  generationMode?: string;
  provider?: string;
  model?: string;
  customApiEndpoint?: string;
  depth?: string;
  outputFormat?: string;
  mindMapMode?: string;
  targetPaths?: string[];
  scope?: string;
  contextWindow?: number;
  concurrentRequests?: number;
  rateLimitDelay?: number;
}

export function activate(context: vscode.ExtensionContext) {
  const secretManager = SecretStorageManager.getInstance(context);

  const sidebarProvider = new SidebarProvider(
    context.extensionUri,
    secretManager,
  );
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      "aiDocGenerator.sidebar",
      sidebarProvider,
    ),
  );

  const docGenerator = new DocGeneratorService(context, secretManager);
  const localDocGenerator = new LocalDocumentationGenerator();
  const reviewPromptService = new ReviewPromptService(context);
  void reviewPromptService
    .shouldShowOnActivation()
    .then((visible) => {
      sidebarProvider.setReviewPromptVisible(visible);
    })
    .catch((error) => {
      console.error("[Documint] review card activation error:", error);
    });
  let activeCancellationSource: vscode.CancellationTokenSource | undefined;

  function resolveRunProvider(provider?: string): string {
    return ProviderFactory.resolveProviderName(provider);
  }

  function sendsCodeToExternalProvider(provider: string): boolean {
    if (provider === "ollama" || provider === "lmstudio") {
      return false;
    }

    if (provider === "custom") {
      const endpoint = getDocuMintConfiguration()
        .get<string>("customApiEndpoint");
      return !evaluateCustomEndpoint(endpoint).isLocal;
    }

    return true;
  }

  function resolveTargetWorkspace(
    targetPaths: string[] | undefined,
    workspaceFolders: readonly vscode.WorkspaceFolder[],
  ): vscode.WorkspaceFolder | undefined {
    if (!targetPaths || targetPaths.length === 0) {
      return workspaceFolders[0];
    }

    const resolvedFolders = targetPaths.map((targetPath) =>
      vscode.workspace.getWorkspaceFolder(vscode.Uri.file(targetPath)),
    );
    const first = resolvedFolders[0];
    if (!first) {
      return undefined;
    }

    const firstUri = first.uri.toString();
    if (
      resolvedFolders.some(
        (folder) => !folder || folder.uri.toString() !== firstUri,
      )
    ) {
      return undefined;
    }

    return first;
  }

  async function ensureGenerationAllowed(
    provider: string,
    workspaceFolder: vscode.WorkspaceFolder,
  ): Promise<boolean> {
    if (!vscode.workspace.isTrusted) {
      vscode.window.showErrorMessage(
        "DocuMint requires a trusted workspace before reading project files.",
      );
      return false;
    }

    if (!sendsCodeToExternalProvider(provider)) {
      return true;
    }

    const consentKey = `cloud-consent:${provider}:${workspaceFolder.uri.toString()}`;
    if (context.workspaceState.get<boolean>(consentKey)) {
      return true;
    }

    const selection = await vscode.window.showWarningMessage(
      `DocuMint will send selected source code to ${provider} to generate documentation.`,
      { modal: true },
      "Continue",
    );

    if (selection !== "Continue") {
      sidebarProvider.addLogEntry("Generation cancelled before sending code", "info");
      return false;
    }

    await context.workspaceState.update(consentKey, true);
    return true;
  }

  async function refreshConfiguredApiKeyStatus(): Promise<void> {
    const provider = resolveRunProvider(
      getDocuMintConfiguration()
        .get<string>("aiProvider"),
    );
    const apiKey = await secretManager.getApiKey(provider);
    sidebarProvider.updateApiKeyStatus(!!apiKey, provider);
  }

  void refreshConfiguredApiKeyStatus();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (affectsDocuMintConfiguration(event, "aiProvider")) {
        void refreshConfiguredApiKeyStatus();
      }
    }),
  );

  async function runGeneration(payload: GenerationCommandPayload = {}) {
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders || workspaceFolders.length === 0) {
      vscode.window.showErrorMessage("No workspace folder open");
      return;
    }

    if (
      activeCancellationSource &&
      !activeCancellationSource.token.isCancellationRequested
    ) {
      vscode.window.showWarningMessage(
        "Documentation generation is already running",
      );
      return;
    }

    const workspaceFolder = resolveTargetWorkspace(
      payload.targetPaths,
      workspaceFolders,
    );
    if (!workspaceFolder) {
      const message =
        "Selected files and folders must belong to the same open workspace folder.";
      sidebarProvider.reportError(message);
      sidebarProvider.addLogEntry(message, "error");
      vscode.window.showErrorMessage(message);
      return;
    }

    const generationMode = normalizeGenerationMode(
      payload.generationMode ??
        getDocuMintConfiguration()
          .get<string>("generationMode"),
    );
    const mindMapMode = normalizeMindMapMode(
      payload.mindMapMode ?? getDocuMintConfiguration().get<string>("mindMapMode"),
    );
    if (generationMode === "local") {
      if (!vscode.workspace.isTrusted) {
        const message =
          "DocuMint requires a trusted workspace before reading project files.";
        sidebarProvider.setGeneratingState(false);
        sidebarProvider.reportError(message);
        sidebarProvider.addLogEntry(message, "error");
        vscode.window.showErrorMessage(message);
        return;
      }

      const cancellationSource = new vscode.CancellationTokenSource();
      activeCancellationSource = cancellationSource;
      localDocGenerator.setCancellationToken(cancellationSource.token);
      localDocGenerator.setProgressCallback((progress) => {
        sidebarProvider.updateProgress(progress);
        sidebarProvider.addLogEntry(progress.message || "Processing locally...", "info");
      });
      sidebarProvider.setGeneratingState(true);

      try {
        const outputPaths: GeneratedOutputPaths =
          await localDocGenerator.generateDocumentation(workspaceFolder, {
            mindMapMode,
            outputFormat:
              (payload.outputFormat as "markdown" | "html" | "both") || "both",
            targetPaths: payload.targetPaths,
          });

        sidebarProvider.setGeneratingState(false);
        sidebarProvider.completeGeneration();
        sidebarProvider.addLogEntry(
          "Local Documentation generation completed!",
          "success",
        );
        void reviewPromptService
          .recordSuccessfulGeneration()
          .then((visible) => {
            if (visible) sidebarProvider.setReviewPromptVisible(true);
          })
          .catch((error) => {
            console.error("[Documint] review card state error:", error);
          });

        const actions: string[] = [];
        if (outputPaths.html) actions.push("Open HTML");
        if (outputPaths.markdown) actions.push("Open Markdown");

        const fileCount =
          (outputPaths.html ? 1 : 0) + (outputPaths.markdown ? 1 : 0);
        vscode.window
          .showInformationMessage(
            `Local Documentation generated successfully (${fileCount} file${fileCount > 1 ? "s" : ""})`,
            ...actions,
          )
          .then((selection) => {
            if (selection === "Open HTML" && outputPaths.html) {
              vscode.commands.executeCommand(
                "vscode.open",
                vscode.Uri.file(outputPaths.html),
              );
            } else if (selection === "Open Markdown" && outputPaths.markdown) {
              vscode.commands.executeCommand(
                "vscode.open",
                vscode.Uri.file(outputPaths.markdown),
              );
            }
          })
          .then(undefined, (err) =>
            console.error("[Documint] showInformationMessage error:", err),
          );
      } catch (error) {
        const wasCancelled = cancellationSource.token.isCancellationRequested;
        const docError = wasCancelled
          ? new DocumentationError("Generation cancelled by user", "scan")
          : error instanceof DocumentationError
            ? error
            : new DocumentationError(
                error instanceof Error ? error.message : String(error),
                "format",
              );
        sidebarProvider.setGeneratingState(false);
        sidebarProvider.reportError(docError.message);
        sidebarProvider.addLogEntry(`Error: ${docError.message}`, "error");
        if (wasCancelled) {
          vscode.window.showInformationMessage("Local Documentation generation cancelled");
        } else {
          vscode.window.showErrorMessage(
            `Local Documentation generation failed: ${docError.message}`,
          );
        }
      } finally {
        if (activeCancellationSource === cancellationSource) {
          activeCancellationSource = undefined;
        }
        cancellationSource.dispose();
      }
      return;
    }

    const configuration = getDocuMintConfiguration();
    const configuredModel = configuration.get<string>("model");
    const normalizedDepth = normalizeDocumentationDepth(
      payload.depth,
      configuration.get<string>("documentationDepth"),
    );
    const runSelection = resolveProviderSelection(
      resolveRunProvider(payload.provider),
      payload.model ?? configuredModel,
    );
    const providerName = runSelection.provider;
    const modelName = runSelection.model;

    if (payload.model?.trim() && payload.model.trim() !== modelName && modelName) {
      sidebarProvider.addLogEntry(
        `Model adjusted to ${modelName} for ${providerName}.`,
        "info",
      );
    }

    if (
      (providerName === "ollama" || providerName === "lmstudio") &&
      !modelName
    ) {
      const message = localPresetModelRequiredMessage(providerName);
      sidebarProvider.reportError(message);
      sidebarProvider.addLogEntry(message, "error");
      vscode.window.showErrorMessage(message);
      return;
    }

    if (providerName === "custom") {
      const configuration = getDocuMintConfiguration();
      const endpointInput =
        payload.customApiEndpoint?.trim() ||
        configuration.get<string>("customApiEndpoint")?.trim() ||
        "";
      const endpointPolicy = evaluateCustomEndpoint(endpointInput);

      if (!endpointPolicy.valid) {
        const message =
          endpointPolicy.reason ??
          "Custom Endpoint URL must be a valid supported endpoint.";
        sidebarProvider.reportError(message);
        sidebarProvider.addLogEntry(message, "error");
        vscode.window.showErrorMessage(message);
        return;
      }

      const endpoint = endpointPolicy.normalizedEndpoint;
      if (payload.customApiEndpoint?.trim()) {
        await configuration.update(
          "customApiEndpoint",
          endpoint,
          vscode.ConfigurationTarget.Workspace,
        );
      }
    }

    if (!(await ensureGenerationAllowed(providerName, workspaceFolder))) {
      return;
    }

    const cancellationSource = new vscode.CancellationTokenSource();
    activeCancellationSource = cancellationSource;
    docGenerator.setCancellationToken(cancellationSource.token);

    docGenerator.setProgressCallback((progress) => {
      sidebarProvider.updateProgress(progress);
      sidebarProvider.addLogEntry(progress.message || "Processing...", "info");
    });

    sidebarProvider.setGeneratingState(true);
    setWorkspaceScannerRunTargets(payload.targetPaths);

    try {
      const cachePreparation = await prepareGenerationCacheCompatibility(
        workspaceFolder,
        {
          providerName,
          model: modelName,
          depth: normalizedDepth,
          contextWindow: payload.contextWindow,
          customApiEndpoint: payload.customApiEndpoint,
        },
      );
      if (cachePreparation.cacheReset) {
        sidebarProvider.addLogEntry(
          "Generation settings changed; only compatible semantic notes will be reused.",
          "info",
        );
      }

      const outputPaths: GeneratedOutputPaths = await generationRunContext.run(
        payload.contextWindow,
        () =>
          docGenerator.generateDocumentation(workspaceFolder, {
            mindMapMode,
            provider: providerName,
            model: modelName,
            depth: normalizedDepth,
            outputFormat:
              (payload.outputFormat as "markdown" | "html" | "both") || "both",
            scope:
              (payload.scope as "workspace" | "folder" | "current-file") ??
              "workspace",
            targetPaths: payload.targetPaths,
            contextWindow: payload.contextWindow,
            concurrentRequests: payload.concurrentRequests,
            rateLimitDelay: payload.rateLimitDelay,
          }),
      );

      await sanitizeGeneratedOutputs(outputPaths);
      await commitGenerationCacheCompatibility(
        workspaceFolder,
        cachePreparation,
      );

      sidebarProvider.setGeneratingState(false);
      sidebarProvider.completeGeneration();
      sidebarProvider.addLogEntry(
        "Documentation generation completed!",
        "success",
      );
      void reviewPromptService
        .recordSuccessfulGeneration()
        .then((visible) => {
          if (visible) sidebarProvider.setReviewPromptVisible(true);
        })
        .catch((error) => {
          console.error("[Documint] review card state error:", error);
        });

      const actions: string[] = [];
      if (outputPaths.html) actions.push("Open HTML");
      if (outputPaths.markdown) actions.push("Open Markdown");

      const fileCount =
        (outputPaths.html ? 1 : 0) + (outputPaths.markdown ? 1 : 0);
      vscode.window
        .showInformationMessage(
          `Documentation generated successfully (${fileCount} file${fileCount > 1 ? "s" : ""})`,
          ...actions,
        )
        .then((selection) => {
          if (selection === "Open HTML" && outputPaths.html) {
            vscode.commands.executeCommand(
              "vscode.open",
              vscode.Uri.file(outputPaths.html),
            );
          } else if (selection === "Open Markdown" && outputPaths.markdown) {
            vscode.commands.executeCommand(
              "vscode.open",
              vscode.Uri.file(outputPaths.markdown),
            );
          }
        })
        .then(undefined, (err) =>
          console.error("[Documint] showInformationMessage error:", err),
        );
    } catch (error) {
      const wasCancelled = cancellationSource.token.isCancellationRequested;
      const docError = wasCancelled
        ? new DocumentationError("Generation cancelled by user", "api")
        : error instanceof DocumentationError
          ? error
          : new DocumentationError(
              error instanceof Error ? error.message : String(error),
              "api",
            );
      sidebarProvider.setGeneratingState(false);
      sidebarProvider.reportError(docError.message);
      sidebarProvider.addLogEntry(`Error: ${docError.message}`, "error");
      if (wasCancelled) {
        vscode.window.showInformationMessage("Documentation generation cancelled");
      } else {
        vscode.window.showErrorMessage(
          `Documentation generation failed: ${docError.message}`,
        );
      }
    } finally {
      setWorkspaceScannerRunTargets(undefined);
      if (activeCancellationSource === cancellationSource) {
        activeCancellationSource = undefined;
      }
      cancellationSource.dispose();
    }
  }

  async function clearDocumentationCache() {
    if (
      activeCancellationSource &&
      !activeCancellationSource.token.isCancellationRequested
    ) {
      const message = "Cannot clear cache while documentation generation is running.";
      sidebarProvider.addLogEntry(message, "warning");
      vscode.window.showWarningMessage(message);
      return;
    }

    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders || workspaceFolders.length === 0) {
      const message = "No workspace folder open";
      sidebarProvider.addLogEntry(message, "error");
      vscode.window.showErrorMessage(message);
      return;
    }

    const cacheFiles = [
      ".documint-cache.json",
      ".documint-visual-cache.json",
      ".documint-generation-cache-key.json",
      LOCAL_DOCUMENTATION_CACHE_FILE,
      INCREMENTAL_DOCUMENTATION_CACHE_FILE,
      ".documint-mind-map-cache.json",
    ];
    let deletedCount = 0;

    for (const folder of workspaceFolders) {
      for (const outputDirectory of [
        DOCUMINT_OUTPUT_DIRECTORY,
        LEGACY_DOCUMINT_OUTPUT_DIRECTORY,
      ]) {
        const outputFolder = vscode.Uri.joinPath(folder.uri, outputDirectory);
        for (const cacheFile of cacheFiles) {
          const target = vscode.Uri.joinPath(outputFolder, cacheFile);
          try {
            await vscode.workspace.fs.delete(target, {
              recursive: false,
              useTrash: false,
            });
            deletedCount++;
          } catch {
            // Missing cache files are expected for fresh or migrated workspaces.
          }
        }
      }
    }

    const message =
      deletedCount > 0
        ? `Cleared ${deletedCount} documentation cache file${deletedCount === 1 ? "" : "s"}.`
        : "No documentation cache files found.";
    sidebarProvider.addLogEntry(message, deletedCount > 0 ? "success" : "info");
    vscode.window.showInformationMessage(message);
  }

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "aiDocGenerator.generateDocumentation",
      async (payload?: GenerationCommandPayload) => {
        await runGeneration(payload ?? {});
      },
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("aiDocGenerator.cancelGeneration", () => {
      if (
        activeCancellationSource &&
        !activeCancellationSource.token.isCancellationRequested
      ) {
        activeCancellationSource.cancel();
        sidebarProvider.addLogEntry("Cancelling generation...", "warning");
        return;
      }

      sidebarProvider.addLogEntry("No active generation to cancel", "info");
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "aiDocGenerator.reviewPromptPresented",
      async () => {
        await reviewPromptService.markPresented();
      },
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "aiDocGenerator.reviewMarketplace",
      async (rating?: number) => {
        sidebarProvider.setReviewPromptVisible(false);
        await reviewPromptService.reviewOnMarketplace(rating);
      },
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "aiDocGenerator.reviewFeedback",
      async (payload?: { feedback?: string; rating?: number }) => {
        const opened = await reviewPromptService.sendFeedback(
          payload?.feedback ?? "",
          payload?.rating,
        );
        if (opened) {
          sidebarProvider.setReviewPromptVisible(false);
        }
      },
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "aiDocGenerator.reviewLater",
      async () => {
        await reviewPromptService.postpone();
        sidebarProvider.setReviewPromptVisible(false);
      },
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "aiDocGenerator.reviewNever",
      async () => {
        await reviewPromptService.disable();
        sidebarProvider.setReviewPromptVisible(false);
      },
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("aiDocGenerator.clearCache", async () => {
      await clearDocumentationCache();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "aiDocGenerator.pickAndGenerateFile",
      async (payload?: GenerationCommandPayload) => {
        const uris = await vscode.window.showOpenDialog({
          canSelectFiles: true,
          canSelectFolders: false,
          canSelectMany: false,
          openLabel: "Generate Docs for This File",
          filters: {
            "Source Files": SOURCE_FILE_PICKER_EXTENSIONS,
          },
        });
        if (!uris || uris.length === 0) {
          sidebarProvider.setGeneratingState(false);
          return;
        }
        await runGeneration({
          ...payload,
          scope: "current-file",
          targetPaths: [uris[0].fsPath],
        });
      },
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "aiDocGenerator.pickAndGenerateFolder",
      async (payload?: GenerationCommandPayload) => {
        const uris = await vscode.window.showOpenDialog({
          canSelectFiles: false,
          canSelectFolders: true,
          canSelectMany: false,
          openLabel: "Generate Docs for This Folder",
        });
        if (!uris || uris.length === 0) {
          sidebarProvider.setGeneratingState(false);
          return;
        }
        await runGeneration({
          ...payload,
          scope: "folder",
          targetPaths: [uris[0].fsPath],
        });
      },
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "aiDocGenerator.configureApiKey",
      async (provider?: string) => {
        const targetProvider = resolveRunProvider(provider);
        if (
          targetProvider === "ollama" ||
          targetProvider === "lmstudio"
        ) {
          vscode.window.showInformationMessage(
            `${targetProvider === "ollama" ? "Ollama" : "LM Studio"} does not require an API key.`,
          );
          return;
        }

        const apiKey = await vscode.window.showInputBox({
          prompt: `Enter your ${targetProvider} API Key`,
          placeHolder: targetProvider === "anthropic" ? "sk-ant-..." : "sk-...",
          password: true,
          ignoreFocusOut: true,
        });
        const trimmedApiKey = apiKey?.trim();
        if (!trimmedApiKey) {
          return;
        }

        const isValid = await secretManager.validateApiKey(
          targetProvider,
          trimmedApiKey,
        );
        if (!isValid) {
          vscode.window.showErrorMessage(
            `Invalid API key format for ${targetProvider}.`,
          );
          return;
        }

        const stored = await secretManager.storeApiKey(
          targetProvider,
          trimmedApiKey,
        );
        if (!stored) {
          vscode.window.showErrorMessage(
            `Failed to store API key for ${targetProvider}.`,
          );
          return;
        }

        await refreshConfiguredApiKeyStatus();
        vscode.window.showInformationMessage(
          `API Key for ${targetProvider} saved successfully!`,
        );
      },
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "aiDocGenerator.updateSettings",
      (_settings) => {
        // Settings are persisted via the sidebar state; no-op here
      },
    ),
  );
}

export function deactivate() {}
