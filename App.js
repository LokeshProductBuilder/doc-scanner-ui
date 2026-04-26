import { CameraView, useCameraPermissions } from "expo-camera";
import * as FileSystem from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { StatusBar } from "expo-status-bar";
import { useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

const OPENAI_MODEL = "gpt-4.1-mini";
const OPENAI_API_KEY = process.env.EXPO_PUBLIC_OPENAI_API_KEY;
const EXPORT_FORMATS = ["PDF", "DOC", "DOCX", "TXT", "HTML", "JSON", "JPG", "PNG"];

const BASE_HISTORY_ITEMS = [
  {
    id: "seed-1",
    title: "Utility Bill - April",
    pages: 2,
    date: "Today, 9:40 AM",
    status: "PDF",
    tags: ["utility_bill"],
    output: "Sample utility bill content.",
  },
  {
    id: "seed-2",
    title: "Passport Copy",
    pages: 1,
    date: "Yesterday, 6:10 PM",
    status: "JPG",
    tags: ["passport"],
    output: "Sample passport content.",
  },
];

function mimeTypeFromUri(uri) {
  const extension = uri.split(".").pop()?.toLowerCase();
  if (extension === "png") return "image/png";
  if (extension === "webp") return "image/webp";
  return "image/jpeg";
}

function todayLabel() {
  return new Date().toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function sanitizeFileName(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "document";
}

function htmlEscape(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export default function App() {
  const [activeTab, setActiveTab] = useState("Dashboard");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [capturedImageUri, setCapturedImageUri] = useState(null);
  const [cameraFacing, setCameraFacing] = useState("back");
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [mediaPermission, requestMediaPermission] = ImagePicker.useMediaLibraryPermissions();
  const cameraRef = useRef(null);

  const [scanResult, setScanResult] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [savedHistory, setSavedHistory] = useState([]);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorTitle, setEditorTitle] = useState("");
  const [editorContent, setEditorContent] = useState("");
  const [editorSelection, setEditorSelection] = useState({ start: 0, end: 0 });
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [editorFontSize, setEditorFontSize] = useState(15);
  const [editorLineSpacing, setEditorLineSpacing] = useState(1.5);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportTarget, setExportTarget] = useState(null);
  const [isExporting, setIsExporting] = useState(false);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState([]);
  const [pinByDocumentId, setPinByDocumentId] = useState({});
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [unlockPinInput, setUnlockPinInput] = useState("");
  const [unlockTarget, setUnlockTarget] = useState(null);
  const [documentViewerOpen, setDocumentViewerOpen] = useState(false);
  const [viewerTarget, setViewerTarget] = useState(null);

  const historyItems = useMemo(() => [...savedHistory, ...BASE_HISTORY_ITEMS], [savedHistory]);

  const dashboardCards = useMemo(
    () => [
      { label: "Scanned Today", value: `${savedHistory.length} docs` },
      { label: "Detected Types", value: `${new Set(savedHistory.map((item) => item.status)).size || 0} types` },
      { label: "History Items", value: `${historyItems.length} total` },
    ],
    [historyItems.length, savedHistory]
  );

  const openCamera = async () => {
    if (!cameraPermission?.granted) {
      const permission = await requestCameraPermission();
      if (!permission.granted) {
        Alert.alert("Camera permission required", "Please allow camera access to scan a document.");
        return;
      }
    }
    setCameraOpen(true);
  };

  const pickImageFromLibrary = async () => {
    if (!mediaPermission?.granted) {
      const permission = await requestMediaPermission();
      if (!permission.granted) {
        Alert.alert("Photo permission required", "Please allow photo access to upload a document.");
        return;
      }
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      quality: 1,
    });

    if (!result.canceled && result.assets?.length) {
      setCapturedImageUri(result.assets[0].uri);
      setScanResult(null);
    }
  };

  const capturePhoto = async () => {
    if (!cameraRef.current) return;
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 1 });
      setCapturedImageUri(photo.uri);
      setScanResult(null);
      setCameraOpen(false);
    } catch {
      Alert.alert("Capture failed", "Could not take photo. Please try again.");
    }
  };

  const toggleCameraFacing = () => {
    setCameraFacing((current) => (current === "back" ? "front" : "back"));
  };

  const analyzeDocument = async () => {
    if (!capturedImageUri) {
      Alert.alert("No image selected", "Capture or upload a document first.");
      return;
    }
    if (!OPENAI_API_KEY) {
      Alert.alert(
        "API key missing",
        "Set EXPO_PUBLIC_OPENAI_API_KEY in your environment to enable text scanning."
      );
      return;
    }

    setIsAnalyzing(true);
    try {
      const base64 = await FileSystem.readAsStringAsync(capturedImageUri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      const mimeType = mimeTypeFromUri(capturedImageUri);

      const schema = {
        type: "object",
        additionalProperties: false,
        properties: {
          documentType: { type: "string" },
          title: { type: "string" },
          primaryLanguage: { type: "string" },
          detectedLanguages: { type: "array", items: { type: "string" } },
          tags: { type: "array", items: { type: "string" } },
          extractedText: { type: "string" },
          structuredFields: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: { key: { type: "string" }, value: { type: "string" } },
              required: ["key", "value"],
            },
          },
          formattedOutput: { type: "string" },
        },
        required: [
          "documentType",
          "title",
          "primaryLanguage",
          "detectedLanguages",
          "tags",
          "extractedText",
          "structuredFields",
          "formattedOutput",
        ],
      };

      const response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: OPENAI_MODEL,
          input: [
            {
              role: "system",
              content: [
                {
                  type: "input_text",
                  text:
                    "You are an advanced OCR and document intelligence system. Detect text in all visible languages. Classify document type and return a type-aware format. For passports, output a passport-style section with identity fields and MRZ if visible. For invoices/receipts/contracts/forms, produce a structured, domain-specific layout. Keep original language text and preserve important numbers exactly.",
                },
              ],
            },
            {
              role: "user",
              content: [
                { type: "input_text", text: "Analyze this scanned document." },
                { type: "input_image", image_url: `data:${mimeType};base64,${base64}` },
              ],
            },
          ],
          text: {
            format: {
              type: "json_schema",
              name: "document_scan_result",
              schema,
              strict: true,
            },
          },
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || "OpenAI request failed");
      }

      const json = await response.json();
      const parsed = JSON.parse(json.output_text || "{}");
      setScanResult(parsed);
      setPreviewOpen(true);
    } catch (error) {
      Alert.alert("Scan failed", "Could not analyze this image. Please retry with a clearer image.");
      console.error(error);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const saveScan = () => {
    if (!scanResult) return;
    const item = {
      id: `saved-${Date.now()}`,
      title: scanResult.title || "Scanned Document",
      pages: 1,
      date: todayLabel(),
      status: (scanResult.documentType || "doc").toUpperCase(),
      tags: scanResult.tags || [],
      output: scanResult.formattedOutput || "",
      imageUri: capturedImageUri,
    };
    setSavedHistory((current) => [item, ...current]);
    setPreviewOpen(false);
    setActiveTab("History");
  };

  const updateEditorContent = (nextValue, shouldTrackHistory = true) => {
    if (shouldTrackHistory) {
      setUndoStack((current) => [...current.slice(-39), editorContent]);
      setRedoStack([]);
    }
    setEditorContent(nextValue);
  };

  const applyEditorTransformation = (transformer) => {
    const { start, end } = editorSelection;
    const selectedText = editorContent.slice(start, end);
    const replacement = transformer(selectedText);
    const nextContent = `${editorContent.slice(0, start)}${replacement}${editorContent.slice(end)}`;
    updateEditorContent(nextContent);
    const caretPosition = start + replacement.length;
    setEditorSelection({ start: caretPosition, end: caretPosition });
  };

  const wrapSelectedText = (prefix, suffix = prefix) => {
    applyEditorTransformation((selectedText) => {
      const value = selectedText || "text";
      return `${prefix}${value}${suffix}`;
    });
  };

  const prefixSelectedLines = (prefix) => {
    applyEditorTransformation((selectedText) => {
      const value = selectedText || "New line";
      return value
        .split("\n")
        .map((line) => `${prefix}${line}`)
        .join("\n");
    });
  };

  const insertTemplate = (templateText) => {
    const { start, end } = editorSelection;
    const nextContent = `${editorContent.slice(0, start)}${templateText}${editorContent.slice(end)}`;
    updateEditorContent(nextContent);
    const caretPosition = start + templateText.length;
    setEditorSelection({ start: caretPosition, end: caretPosition });
  };

  const openEditor = () => {
    if (!scanResult) return;
    setEditorTitle(scanResult.title || "Scanned Document");
    setEditorContent(scanResult.formattedOutput || scanResult.extractedText || "");
    setUndoStack([]);
    setRedoStack([]);
    setPreviewOpen(false);
    setEditorOpen(true);
  };

  const saveFromEditor = () => {
    if (!scanResult) return;
    const item = {
      id: `saved-${Date.now()}`,
      title: editorTitle || scanResult.title || "Scanned Document",
      pages: 1,
      date: todayLabel(),
      status: (scanResult.documentType || "doc").toUpperCase(),
      tags: scanResult.tags || [],
      output: editorContent || scanResult.formattedOutput || "",
      imageUri: capturedImageUri,
    };
    setSavedHistory((current) => [item, ...current]);
    setEditorOpen(false);
    setActiveTab("History");
  };

  const undoEdit = () => {
    setUndoStack((currentUndo) => {
      if (!currentUndo.length) return currentUndo;
      const previous = currentUndo[currentUndo.length - 1];
      setRedoStack((currentRedo) => [...currentRedo, editorContent]);
      setEditorContent(previous);
      return currentUndo.slice(0, -1);
    });
  };

  const redoEdit = () => {
    setRedoStack((currentRedo) => {
      if (!currentRedo.length) return currentRedo;
      const next = currentRedo[currentRedo.length - 1];
      setUndoStack((currentUndo) => [...currentUndo, editorContent]);
      setEditorContent(next);
      return currentRedo.slice(0, -1);
    });
  };

  const openExportModal = (item) => {
    setExportTarget(item);
    setExportModalOpen(true);
  };

  const toggleHistorySelection = (documentId) => {
    setSelectedHistoryIds((current) =>
      current.includes(documentId) ? current.filter((id) => id !== documentId) : [...current, documentId]
    );
  };

  const openPinCreation = () => {
    if (!selectedHistoryIds.length) {
      Alert.alert("No documents selected", "Select at least one document in History to apply PIN protection.");
      return;
    }
    setNewPin("");
    setConfirmPin("");
    setPinModalOpen(true);
  };

  const applyPinToSelected = () => {
    if (!newPin || newPin.length < 4) {
      Alert.alert("Invalid PIN", "Use a PIN with at least 4 digits.");
      return;
    }
    if (!/^\d+$/.test(newPin)) {
      Alert.alert("Invalid PIN", "PIN must contain digits only.");
      return;
    }
    if (newPin !== confirmPin) {
      Alert.alert("PIN mismatch", "PIN and confirmation do not match.");
      return;
    }

    setPinByDocumentId((current) => {
      const next = { ...current };
      selectedHistoryIds.forEach((id) => {
        next[id] = newPin;
      });
      return next;
    });
    setPinModalOpen(false);
    setSelectedHistoryIds([]);
  };

  const openDocumentWithProtection = (item) => {
    const pin = pinByDocumentId[item.id];
    if (!pin) {
      setViewerTarget(item);
      setDocumentViewerOpen(true);
      return;
    }
    setUnlockTarget(item);
    setUnlockPinInput("");
    setUnlockModalOpen(true);
  };

  const submitUnlockPin = () => {
    if (!unlockTarget) return;
    const expectedPin = pinByDocumentId[unlockTarget.id];
    if (unlockPinInput === expectedPin) {
      setUnlockModalOpen(false);
      setViewerTarget(unlockTarget);
      setDocumentViewerOpen(true);
      return;
    }
    Alert.alert("Incorrect PIN", "The PIN entered is incorrect.");
  };

  const createHtmlDocument = (item) => {
    const content = item.output || "";
    const tags = item.tags?.length ? item.tags.map((tag) => `#${tag}`).join(" ") : "none";
    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${htmlEscape(item.title)}</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 40px; color: #0f172a; }
      h1 { margin-bottom: 8px; }
      .meta { color: #475569; margin-bottom: 24px; }
      pre { white-space: pre-wrap; font-family: inherit; line-height: 1.5; }
    </style>
  </head>
  <body>
    <h1>${htmlEscape(item.title)}</h1>
    <div class="meta">Type: ${htmlEscape(item.status)} | Date: ${htmlEscape(item.date)} | Tags: ${htmlEscape(tags)}</div>
    <pre>${htmlEscape(content)}</pre>
  </body>
</html>`;
  };

  const shareOrInform = async (uri, format) => {
    if (Platform.OS === "web") {
      Alert.alert("Export ready", `${format} file created in app storage.\nPath: ${uri}`);
      return;
    }
    const canShare = await Sharing.isAvailableAsync();
    if (!canShare) {
      Alert.alert("Export created", `File saved at: ${uri}`);
      return;
    }
    await Sharing.shareAsync(uri, { dialogTitle: `Export as ${format}` });
  };

  const exportDocument = async (item, format) => {
    if (!item) return;
    setIsExporting(true);
    try {
      const safeName = sanitizeFileName(item.title);
      const basePath = `${FileSystem.cacheDirectory}${safeName}-${Date.now()}`;
      const content = item.output || "No document content available.";
      const payload = {
        title: item.title,
        date: item.date,
        status: item.status,
        tags: item.tags || [],
        content,
      };

      let exportUri = "";

      if (format === "PDF") {
        const html = createHtmlDocument(item);
        const result = await Print.printToFileAsync({ html });
        exportUri = result.uri;
      } else if (format === "HTML") {
        exportUri = `${basePath}.html`;
        await FileSystem.writeAsStringAsync(exportUri, createHtmlDocument(item));
      } else if (format === "TXT") {
        exportUri = `${basePath}.txt`;
        await FileSystem.writeAsStringAsync(exportUri, content);
      } else if (format === "JSON") {
        exportUri = `${basePath}.json`;
        await FileSystem.writeAsStringAsync(exportUri, JSON.stringify(payload, null, 2));
      } else if (format === "DOC" || format === "DOCX") {
        exportUri = `${basePath}.${format.toLowerCase()}`;
        const docLikeContent = `${item.title}\n${item.date}\n${(item.tags || []).join(", ")}\n\n${content}`;
        await FileSystem.writeAsStringAsync(exportUri, docLikeContent);
      } else if (format === "JPG" || format === "PNG") {
        if (!item.imageUri) {
          Alert.alert("Image unavailable", `This document has no source image to export as ${format}.`);
          return;
        }
        const sourceMime = mimeTypeFromUri(item.imageUri);
        const data = await FileSystem.readAsStringAsync(item.imageUri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        const targetUri = `${basePath}.${format.toLowerCase()}`;
        await FileSystem.writeAsStringAsync(targetUri, data, {
          encoding: FileSystem.EncodingType.Base64,
        });
        if (sourceMime === "image/webp" && format !== "PNG") {
          Alert.alert("Note", "Image exported with original encoding bytes; compatibility may vary.");
        }
        exportUri = targetUri;
      }

      if (!exportUri) throw new Error("Failed to generate export file.");
      await shareOrInform(exportUri, format);
      setExportModalOpen(false);
    } catch (error) {
      Alert.alert("Export failed", "Could not export this document in the selected format.");
      console.error(error);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <View style={styles.container}>
        <Text style={styles.headerTitle}>DocSnap</Text>
        <Text style={styles.headerSubtitle}>AI document scanner with multilingual OCR</Text>

        <View style={styles.tabRow}>
          {["Dashboard", "History"].map((tab) => {
            const isActive = tab === activeTab;
            return (
              <TouchableOpacity
                key={tab}
                style={[styles.tabButton, isActive && styles.tabButtonActive]}
                onPress={() => setActiveTab(tab)}
              >
                <Text style={[styles.tabText, isActive && styles.tabTextActive]}>{tab}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {activeTab === "Dashboard" ? (
            <View style={styles.section}>
              <View style={styles.previewCard}>
                <Text style={styles.cardTitle}>Document Preview</Text>
                <Text style={styles.cardBody}>Capture or upload, then run AI scan to extract and format text.</Text>
                <View style={styles.cameraPlaceholder}>
                  {capturedImageUri ? (
                    <Image source={{ uri: capturedImageUri }} style={styles.previewImage} />
                  ) : (
                    <>
                      <View style={styles.cornerTopLeft} />
                      <View style={styles.cornerTopRight} />
                      <View style={styles.cornerBottomLeft} />
                      <View style={styles.cornerBottomRight} />
                      <Text style={styles.cameraHint}>Scan Frame</Text>
                    </>
                  )}
                </View>
                <TouchableOpacity style={styles.primaryButton} onPress={openCamera}>
                  <Text style={styles.primaryButtonText}>Start Scan</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.secondaryWideButton, isAnalyzing && styles.disabledButton]}
                  onPress={analyzeDocument}
                  disabled={isAnalyzing}
                >
                  {isAnalyzing ? (
                    <ActivityIndicator color="#e2e8f0" />
                  ) : (
                    <Text style={styles.secondaryButtonText}>Analyze with OpenAI</Text>
                  )}
                </TouchableOpacity>
              </View>

              <View style={styles.statsRow}>
                {dashboardCards.map((item) => (
                  <View key={item.label} style={styles.statCard}>
                    <Text style={styles.statLabel}>{item.label}</Text>
                    <Text style={styles.statValue}>{item.value}</Text>
                  </View>
                ))}
              </View>

              <View style={styles.quickActions}>
                <Text style={styles.cardTitle}>Quick Actions</Text>
                <View style={styles.actionRow}>
                  <TouchableOpacity style={styles.secondaryButton} onPress={pickImageFromLibrary}>
                    <Text style={styles.secondaryButtonText}>Upload</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.secondaryButton} onPress={() => setCapturedImageUri(null)}>
                    <Text style={styles.secondaryButtonText}>Clear</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          ) : (
            <View style={styles.section}>
              <View style={styles.historyHeader}>
                <Text style={styles.cardTitle}>Scan History</Text>
                <Text style={styles.historyCount}>{historyItems.length} items</Text>
              </View>
              <View style={styles.historyBulkActions}>
                <TouchableOpacity style={styles.secondaryButton} onPress={openPinCreation}>
                  <Text style={styles.secondaryButtonText}>
                    Protect Selected ({selectedHistoryIds.length})
                  </Text>
                </TouchableOpacity>
              </View>

              {historyItems.map((item) => (
                <View key={item.id} style={styles.historyCard}>
                  <TouchableOpacity
                    style={[
                      styles.selectDot,
                      selectedHistoryIds.includes(item.id) && styles.selectDotActive,
                    ]}
                    onPress={() => toggleHistorySelection(item.id)}
                  >
                    <Text style={styles.selectDotText}>{selectedHistoryIds.includes(item.id) ? "✓" : ""}</Text>
                  </TouchableOpacity>
                  <View style={styles.historyIcon}>
                    <Text style={styles.historyIconText}>DOC</Text>
                  </View>
                  <View style={styles.historyBody}>
                    <Text style={styles.historyTitle}>{item.title}</Text>
                    <Text style={styles.historyMeta}>
                      {item.pages} page{item.pages > 1 ? "s" : ""} • {item.date}
                    </Text>
                    {!!item.tags?.length && (
                      <Text style={styles.historyTags}>#{item.tags.slice(0, 4).join(" #")}</Text>
                    )}
                  </View>
                  <View style={styles.historyActions}>
                    <TouchableOpacity style={styles.exportButton} onPress={() => openDocumentWithProtection(item)}>
                      <Text style={styles.exportButtonText}>Open</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.exportButton} onPress={() => openExportModal(item)}>
                      <Text style={styles.exportButtonText}>Export</Text>
                    </TouchableOpacity>
                    <View style={styles.tag}>
                      <Text style={styles.tagText}>{pinByDocumentId[item.id] ? "Locked" : item.status}</Text>
                    </View>
                  </View>
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      </View>

      <Modal visible={cameraOpen} animationType="slide">
        <View style={styles.cameraScreen}>
          <CameraView ref={cameraRef} style={styles.cameraView} facing={cameraFacing}>
            <View style={styles.cameraOverlayTop}>
              <TouchableOpacity style={styles.cameraSmallButton} onPress={() => setCameraOpen(false)}>
                <Text style={styles.cameraSmallButtonText}>Close</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.cameraSmallButton} onPress={toggleCameraFacing}>
                <Text style={styles.cameraSmallButtonText}>Flip</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.cameraOverlayBottom}>
              <TouchableOpacity style={styles.captureButton} onPress={capturePhoto}>
                <View style={styles.captureButtonInner} />
              </TouchableOpacity>
            </View>
          </CameraView>
        </View>
      </Modal>

      <Modal visible={previewOpen} animationType="slide" onRequestClose={() => setPreviewOpen(false)}>
        <SafeAreaView style={styles.previewModal}>
          <View style={styles.previewHeader}>
            <Text style={styles.previewTitle}>Output Preview</Text>
            <TouchableOpacity onPress={() => setPreviewOpen(false)}>
              <Text style={styles.previewClose}>Close</Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={styles.previewBody}>
            <Text style={styles.previewMeta}>Type: {scanResult?.documentType || "-"}</Text>
            <Text style={styles.previewMeta}>Language: {scanResult?.primaryLanguage || "-"}</Text>
            <Text style={styles.previewMeta}>
              Tags: {scanResult?.tags?.length ? scanResult.tags.join(", ") : "none"}
            </Text>
            <Text style={styles.previewSectionTitle}>Formatted Output</Text>
            <Text style={styles.previewText}>{scanResult?.formattedOutput || "-"}</Text>
            <Text style={styles.previewSectionTitle}>Extracted Text</Text>
            <Text style={styles.previewText}>{scanResult?.extractedText || "-"}</Text>
          </ScrollView>
          <View style={styles.previewFooter}>
            <TouchableOpacity style={styles.previewEditButton} onPress={openEditor}>
              <Text style={styles.previewEditText}>Edit Document</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.previewSaveButton} onPress={saveScan}>
              <Text style={styles.previewSaveText}>Save to History</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>

      <Modal visible={editorOpen} animationType="slide" onRequestClose={() => setEditorOpen(false)}>
        <SafeAreaView style={styles.editorModal}>
          <View style={styles.editorHeader}>
            <TextInput
              value={editorTitle}
              onChangeText={setEditorTitle}
              placeholder="Document title"
              placeholderTextColor="#64748b"
              style={styles.editorTitleInput}
            />
            <TouchableOpacity onPress={() => setEditorOpen(false)}>
              <Text style={styles.previewClose}>Close</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.editorToolbar}
            contentContainerStyle={styles.editorToolbarContent}
          >
            <TouchableOpacity style={styles.toolbarButton} onPress={() => wrapSelectedText("**")}>
              <Text style={styles.toolbarText}>B</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolbarButton} onPress={() => wrapSelectedText("_")}>
              <Text style={styles.toolbarText}>I</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolbarButton} onPress={() => wrapSelectedText("__")}>
              <Text style={styles.toolbarText}>U</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolbarButton} onPress={() => prefixSelectedLines("# ")}>
              <Text style={styles.toolbarText}>H1</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolbarButton} onPress={() => prefixSelectedLines("## ")}>
              <Text style={styles.toolbarText}>H2</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolbarButton} onPress={() => prefixSelectedLines("- ")}>
              <Text style={styles.toolbarText}>Bullets</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolbarButton} onPress={() => prefixSelectedLines("1. ")}>
              <Text style={styles.toolbarText}>Numbered</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.toolbarButton}
              onPress={() =>
                insertTemplate(
                  "\n| Field | Value |\n|---|---|\n| Document No | |\n| Issue Date | |\n| Expiry Date | |\n"
                )
              }
            >
              <Text style={styles.toolbarText}>Table</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.toolbarButton}
              onPress={() =>
                insertTemplate(
                  "\n# Passport Document\n## Holder Details\n- Full Name:\n- Nationality:\n- Date of Birth:\n- Passport Number:\n## MRZ\nP<UTO...\n"
                )
              }
            >
              <Text style={styles.toolbarText}>Passport Template</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolbarButton} onPress={undoEdit}>
              <Text style={styles.toolbarText}>Undo</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolbarButton} onPress={redoEdit}>
              <Text style={styles.toolbarText}>Redo</Text>
            </TouchableOpacity>
          </ScrollView>

          <View style={styles.editorControlRow}>
            <Text style={styles.editorControlLabel}>Font</Text>
            <TouchableOpacity
              style={styles.editorControlButton}
              onPress={() => setEditorFontSize((value) => Math.max(12, value - 1))}
            >
              <Text style={styles.editorControlButtonText}>-</Text>
            </TouchableOpacity>
            <Text style={styles.editorControlValue}>{editorFontSize}</Text>
            <TouchableOpacity
              style={styles.editorControlButton}
              onPress={() => setEditorFontSize((value) => Math.min(24, value + 1))}
            >
              <Text style={styles.editorControlButtonText}>+</Text>
            </TouchableOpacity>
            <Text style={styles.editorControlLabel}>Spacing</Text>
            <TouchableOpacity
              style={styles.editorControlButton}
              onPress={() => setEditorLineSpacing((value) => Math.max(1.1, +(value - 0.1).toFixed(1)))}
            >
              <Text style={styles.editorControlButtonText}>-</Text>
            </TouchableOpacity>
            <Text style={styles.editorControlValue}>{editorLineSpacing.toFixed(1)}</Text>
            <TouchableOpacity
              style={styles.editorControlButton}
              onPress={() => setEditorLineSpacing((value) => Math.min(2.4, +(value + 0.1).toFixed(1)))}
            >
              <Text style={styles.editorControlButtonText}>+</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.editorContentArea} contentContainerStyle={styles.editorContentContainer}>
            <Text style={styles.editorSectionTitle}>Editable Document</Text>
            <TextInput
              multiline
              value={editorContent}
              onChangeText={(text) => updateEditorContent(text)}
              onSelectionChange={({ nativeEvent }) => setEditorSelection(nativeEvent.selection)}
              style={[
                styles.editorInput,
                { fontSize: editorFontSize, lineHeight: Math.round(editorFontSize * editorLineSpacing) },
              ]}
              placeholder="Your scanned document content appears here..."
              placeholderTextColor="#64748b"
            />
            <Text style={styles.editorSectionTitle}>Live Preview</Text>
            <View style={styles.editorPreviewCard}>
              <Text
                style={[
                  styles.editorPreviewText,
                  { fontSize: editorFontSize, lineHeight: Math.round(editorFontSize * editorLineSpacing) },
                ]}
              >
                {editorContent || "Nothing to preview yet."}
              </Text>
            </View>
          </ScrollView>

          <View style={styles.editorFooter}>
            <TouchableOpacity style={styles.previewSaveButton} onPress={saveFromEditor}>
              <Text style={styles.previewSaveText}>Save Edited Document</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>

      <Modal visible={exportModalOpen} animationType="slide" onRequestClose={() => setExportModalOpen(false)}>
        <SafeAreaView style={styles.previewModal}>
          <View style={styles.previewHeader}>
            <Text style={styles.previewTitle}>Export Document</Text>
            <TouchableOpacity onPress={() => setExportModalOpen(false)}>
              <Text style={styles.previewClose}>Close</Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={styles.exportBody}>
            <Text style={styles.previewMeta}>{exportTarget?.title || "Selected document"}</Text>
            <Text style={styles.previewMeta}>Choose an export format:</Text>
            <View style={styles.exportGrid}>
              {EXPORT_FORMATS.map((format) => (
                <TouchableOpacity
                  key={format}
                  style={[styles.exportOptionButton, isExporting && styles.disabledButton]}
                  onPress={() => exportDocument(exportTarget, format)}
                  disabled={isExporting}
                >
                  <Text style={styles.exportOptionText}>{format}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {isExporting ? <ActivityIndicator color="#22d3ee" style={{ marginTop: 14 }} /> : null}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <Modal visible={pinModalOpen} animationType="slide" onRequestClose={() => setPinModalOpen(false)}>
        <SafeAreaView style={styles.previewModal}>
          <View style={styles.previewHeader}>
            <Text style={styles.previewTitle}>Set Document PIN</Text>
            <TouchableOpacity onPress={() => setPinModalOpen(false)}>
              <Text style={styles.previewClose}>Close</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.pinBody}>
            <Text style={styles.previewMeta}>
              Apply a PIN to {selectedHistoryIds.length} selected document
              {selectedHistoryIds.length === 1 ? "" : "s"}.
            </Text>
            <TextInput
              value={newPin}
              onChangeText={setNewPin}
              placeholder="Enter PIN (digits only)"
              keyboardType="number-pad"
              secureTextEntry
              placeholderTextColor="#64748b"
              style={styles.pinInput}
            />
            <TextInput
              value={confirmPin}
              onChangeText={setConfirmPin}
              placeholder="Confirm PIN"
              keyboardType="number-pad"
              secureTextEntry
              placeholderTextColor="#64748b"
              style={styles.pinInput}
            />
            <TouchableOpacity style={styles.previewSaveButton} onPress={applyPinToSelected}>
              <Text style={styles.previewSaveText}>Apply PIN Protection</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>

      <Modal visible={unlockModalOpen} animationType="slide" onRequestClose={() => setUnlockModalOpen(false)}>
        <SafeAreaView style={styles.previewModal}>
          <View style={styles.previewHeader}>
            <Text style={styles.previewTitle}>Unlock Document</Text>
            <TouchableOpacity onPress={() => setUnlockModalOpen(false)}>
              <Text style={styles.previewClose}>Close</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.pinBody}>
            <Text style={styles.previewMeta}>Enter PIN to open: {unlockTarget?.title || "document"}</Text>
            <TextInput
              value={unlockPinInput}
              onChangeText={setUnlockPinInput}
              placeholder="Enter PIN"
              keyboardType="number-pad"
              secureTextEntry
              placeholderTextColor="#64748b"
              style={styles.pinInput}
            />
            <TouchableOpacity style={styles.previewSaveButton} onPress={submitUnlockPin}>
              <Text style={styles.previewSaveText}>Unlock</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>

      <Modal
        visible={documentViewerOpen}
        animationType="slide"
        onRequestClose={() => setDocumentViewerOpen(false)}
      >
        <SafeAreaView style={styles.previewModal}>
          <View style={styles.previewHeader}>
            <Text style={styles.previewTitle}>{viewerTarget?.title || "Document"}</Text>
            <TouchableOpacity onPress={() => setDocumentViewerOpen(false)}>
              <Text style={styles.previewClose}>Close</Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={styles.previewBody}>
            <Text style={styles.previewMeta}>Type: {viewerTarget?.status || "-"}</Text>
            <Text style={styles.previewMeta}>
              Tags: {viewerTarget?.tags?.length ? viewerTarget.tags.join(", ") : "none"}
            </Text>
            <Text style={styles.previewSectionTitle}>Document Content</Text>
            <Text style={styles.previewText}>{viewerTarget?.output || "No saved content for this document."}</Text>
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#0f172a",
  },
  container: {
    flex: 1,
    paddingHorizontal: 18,
    paddingTop: 8,
  },
  headerTitle: {
    color: "#f8fafc",
    fontSize: 30,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  headerSubtitle: {
    color: "#94a3b8",
    marginTop: 6,
    fontSize: 14,
  },
  tabRow: {
    marginTop: 20,
    backgroundColor: "#1e293b",
    borderRadius: 12,
    padding: 4,
    flexDirection: "row",
    gap: 6,
  },
  tabButton: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  tabButtonActive: {
    backgroundColor: "#334155",
  },
  tabText: {
    color: "#94a3b8",
    fontWeight: "700",
  },
  tabTextActive: {
    color: "#f8fafc",
  },
  scrollContent: {
    paddingVertical: 16,
    paddingBottom: 40,
  },
  section: {
    gap: 14,
  },
  previewCard: {
    backgroundColor: "#111827",
    borderRadius: 16,
    padding: 16,
    borderColor: "#1f2937",
    borderWidth: 1,
  },
  cardTitle: {
    color: "#f8fafc",
    fontSize: 18,
    fontWeight: "700",
  },
  cardBody: {
    color: "#94a3b8",
    marginTop: 8,
    marginBottom: 14,
    fontSize: 13,
  },
  cameraPlaceholder: {
    height: 210,
    borderRadius: 14,
    backgroundColor: "#0b1220",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 14,
    position: "relative",
    borderColor: "#1f2937",
    borderWidth: 1,
    overflow: "hidden",
  },
  previewImage: {
    width: "100%",
    height: "100%",
  },
  cameraHint: {
    color: "#64748b",
    fontSize: 13,
    fontWeight: "600",
  },
  cornerTopLeft: {
    position: "absolute",
    top: 16,
    left: 16,
    width: 28,
    height: 28,
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderColor: "#22d3ee",
    borderTopLeftRadius: 8,
  },
  cornerTopRight: {
    position: "absolute",
    top: 16,
    right: 16,
    width: 28,
    height: 28,
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderColor: "#22d3ee",
    borderTopRightRadius: 8,
  },
  cornerBottomLeft: {
    position: "absolute",
    bottom: 16,
    left: 16,
    width: 28,
    height: 28,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderColor: "#22d3ee",
    borderBottomLeftRadius: 8,
  },
  cornerBottomRight: {
    position: "absolute",
    bottom: 16,
    right: 16,
    width: 28,
    height: 28,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderColor: "#22d3ee",
    borderBottomRightRadius: 8,
  },
  primaryButton: {
    backgroundColor: "#22d3ee",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  primaryButtonText: {
    color: "#0f172a",
    fontWeight: "800",
    fontSize: 15,
  },
  statsRow: {
    gap: 10,
  },
  statCard: {
    backgroundColor: "#111827",
    borderColor: "#1f2937",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
  },
  statLabel: {
    color: "#94a3b8",
    fontSize: 13,
  },
  statValue: {
    color: "#e2e8f0",
    marginTop: 8,
    fontSize: 20,
    fontWeight: "700",
  },
  quickActions: {
    backgroundColor: "#111827",
    borderColor: "#1f2937",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
  },
  actionRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
  },
  secondaryButton: {
    flex: 1,
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: "center",
  },
  secondaryWideButton: {
    marginTop: 10,
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: "center",
  },
  disabledButton: {
    opacity: 0.7,
  },
  secondaryButtonText: {
    color: "#e2e8f0",
    fontWeight: "600",
  },
  historyHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 2,
    marginBottom: 4,
  },
  historyBulkActions: {
    marginBottom: 6,
  },
  historyCount: {
    color: "#94a3b8",
    fontSize: 13,
  },
  historyCard: {
    backgroundColor: "#111827",
    borderColor: "#1f2937",
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  selectDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderColor: "#475569",
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  selectDotActive: {
    backgroundColor: "#22d3ee",
    borderColor: "#22d3ee",
  },
  selectDotText: {
    color: "#0f172a",
    fontSize: 12,
    fontWeight: "800",
  },
  historyIcon: {
    width: 52,
    height: 52,
    borderRadius: 10,
    backgroundColor: "#0b1220",
    borderColor: "#1f2937",
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  historyIconText: {
    color: "#60a5fa",
    fontWeight: "800",
    fontSize: 12,
  },
  historyBody: {
    flex: 1,
  },
  historyTitle: {
    color: "#e2e8f0",
    fontWeight: "700",
    fontSize: 15,
  },
  historyMeta: {
    color: "#94a3b8",
    marginTop: 5,
    fontSize: 12,
  },
  historyTags: {
    color: "#60a5fa",
    marginTop: 5,
    fontSize: 12,
  },
  historyActions: {
    alignItems: "flex-end",
    gap: 8,
  },
  exportButton: {
    backgroundColor: "#1e293b",
    borderRadius: 8,
    borderColor: "#334155",
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  exportButtonText: {
    color: "#e2e8f0",
    fontWeight: "700",
    fontSize: 12,
  },
  tag: {
    backgroundColor: "#1e293b",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  tagText: {
    color: "#22d3ee",
    fontWeight: "700",
    fontSize: 11,
  },
  cameraScreen: {
    flex: 1,
    backgroundColor: "#000",
  },
  cameraView: {
    flex: 1,
    justifyContent: "space-between",
  },
  cameraOverlayTop: {
    marginTop: 60,
    marginHorizontal: 16,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  cameraSmallButton: {
    backgroundColor: "rgba(15, 23, 42, 0.65)",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  cameraSmallButtonText: {
    color: "#f8fafc",
    fontWeight: "700",
    fontSize: 14,
  },
  cameraOverlayBottom: {
    alignItems: "center",
    marginBottom: 48,
  },
  captureButton: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 4,
    borderColor: "#f8fafc",
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.1)",
  },
  captureButtonInner: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: "#f8fafc",
  },
  previewModal: {
    flex: 1,
    backgroundColor: "#0f172a",
  },
  previewHeader: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomColor: "#1f2937",
    borderBottomWidth: 1,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  previewTitle: {
    color: "#f8fafc",
    fontWeight: "800",
    fontSize: 20,
  },
  previewClose: {
    color: "#60a5fa",
    fontWeight: "700",
  },
  previewBody: {
    padding: 16,
    gap: 10,
  },
  previewMeta: {
    color: "#cbd5e1",
    fontSize: 14,
  },
  previewSectionTitle: {
    marginTop: 10,
    color: "#f8fafc",
    fontWeight: "700",
    fontSize: 16,
  },
  previewText: {
    color: "#e2e8f0",
    lineHeight: 20,
    fontSize: 14,
  },
  previewFooter: {
    padding: 16,
    borderTopColor: "#1f2937",
    borderTopWidth: 1,
    flexDirection: "row",
    gap: 10,
  },
  previewEditButton: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#334155",
    paddingVertical: 13,
    alignItems: "center",
  },
  previewEditText: {
    color: "#e2e8f0",
    fontWeight: "700",
  },
  previewSaveButton: {
    flex: 1,
    backgroundColor: "#22d3ee",
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: "center",
  },
  previewSaveText: {
    color: "#0f172a",
    fontWeight: "800",
  },
  editorModal: {
    flex: 1,
    backgroundColor: "#0f172a",
  },
  editorHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomColor: "#1f2937",
    borderBottomWidth: 1,
    gap: 10,
  },
  editorTitleInput: {
    flex: 1,
    backgroundColor: "#111827",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 10,
    color: "#e2e8f0",
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontWeight: "700",
  },
  editorToolbar: {
    borderBottomColor: "#1f2937",
    borderBottomWidth: 1,
  },
  editorToolbarContent: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  toolbarButton: {
    backgroundColor: "#1e293b",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#334155",
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  toolbarText: {
    color: "#e2e8f0",
    fontWeight: "700",
    fontSize: 12,
  },
  editorControlRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomColor: "#1f2937",
    borderBottomWidth: 1,
  },
  editorControlLabel: {
    color: "#94a3b8",
    fontWeight: "700",
    fontSize: 12,
  },
  editorControlButton: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "#1e293b",
    justifyContent: "center",
    alignItems: "center",
  },
  editorControlButtonText: {
    color: "#e2e8f0",
    fontWeight: "800",
    fontSize: 16,
  },
  editorControlValue: {
    color: "#e2e8f0",
    minWidth: 26,
    textAlign: "center",
    fontWeight: "700",
  },
  editorContentArea: {
    flex: 1,
  },
  editorContentContainer: {
    padding: 16,
    gap: 10,
  },
  editorSectionTitle: {
    color: "#f8fafc",
    fontWeight: "700",
    fontSize: 16,
  },
  editorInput: {
    minHeight: 220,
    backgroundColor: "#111827",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 12,
    color: "#e2e8f0",
    paddingHorizontal: 12,
    paddingVertical: 12,
    textAlignVertical: "top",
  },
  editorPreviewCard: {
    minHeight: 220,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#334155",
    backgroundColor: "#f8fafc",
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  editorPreviewText: {
    color: "#0f172a",
  },
  editorFooter: {
    padding: 16,
    borderTopColor: "#1f2937",
    borderTopWidth: 1,
  },
  exportBody: {
    padding: 16,
    gap: 10,
  },
  pinBody: {
    padding: 16,
    gap: 12,
  },
  pinInput: {
    backgroundColor: "#111827",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 10,
    color: "#e2e8f0",
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  exportGrid: {
    marginTop: 6,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  exportOptionButton: {
    minWidth: 90,
    alignItems: "center",
    backgroundColor: "#1e293b",
    borderRadius: 10,
    borderColor: "#334155",
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  exportOptionText: {
    color: "#e2e8f0",
    fontWeight: "700",
  },
});
