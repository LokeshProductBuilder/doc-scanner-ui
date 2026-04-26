# Doc Scanner UI

A React Native + Expo (SDK 54) document scanner app prototype with AI-powered OCR, editable document output, export tools, and PIN-protected history items.

## Features

- Dashboard with camera capture and image upload
- AI document analysis powered by OpenAI
  - multilingual text recognition
  - document type detection (passport, invoice, receipt, contract, etc.)
  - structured and formatted output generation
- Preview before save
- Built-in document editor
  - title editing
  - formatting shortcuts
  - templates
  - live preview
- History management
  - save scanned/edited documents
  - export in multiple formats (`PDF`, `DOC`, `DOCX`, `TXT`, `HTML`, `JSON`, `JPG`, `PNG`)
  - PIN protection for selected documents
  - locked document access with PIN unlock

## Tech Stack

- Expo SDK 54
- React Native
- `expo-camera`
- `expo-image-picker`
- `expo-file-system`
- `expo-print`
- `expo-sharing`

## Getting Started

1. Install dependencies:

```bash
npm install
```

2. Create environment file:

```bash
cp .env.example .env
```

3. Add your OpenAI key to `.env`:

```env
EXPO_PUBLIC_OPENAI_API_KEY=your_openai_api_key_here
```

4. Start the app:

```bash
npm run web
```

Or run on device/simulator:

```bash
npm run ios
npm run android
```

## Security Note

`EXPO_PUBLIC_OPENAI_API_KEY` is exposed client-side. For production, route OpenAI requests through a secure backend and keep keys server-side.

## Project Structure

- `App.js` - main application UI and feature logic
- `.env.example` - sample environment variables
- `assets/` - app icons and splash assets

## License

Private/internal use unless you add a license file.
