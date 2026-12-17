//! Text in pictures (OCR), on the computer itself — no service, works offline.
//! Windows: Windows.Media.Ocr (the languages installed in Windows). Mac: Apple Vision (VNRecognizeTextRequest).
//! The page sends the picture as a data URL and stores the text in the note (lib/recognize.ts).

/// The text in a picture, one line per line found; "" when there is none.
#[tauri::command]
pub async fn ocr_image(data_url: String) -> Result<String, String> {
    let bytes = crate::data_url_bytes(&data_url)?;
    tauri::async_runtime::spawn_blocking(move || recognize(&bytes))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(windows)]
fn recognize(bytes: &[u8]) -> Result<String, String> {
    use windows::{
        Graphics::Imaging::{
            BitmapAlphaMode, BitmapDecoder, BitmapInterpolationMode, BitmapPixelFormat, BitmapTransform, ColorManagementMode,
            ExifOrientationMode,
        },
        Media::Ocr::OcrEngine,
        Storage::Streams::{DataWriter, InMemoryRandomAccessStream},
    };
    let run = || -> windows::core::Result<String> {
        // A worker thread: make sure Windows Runtime is set up on it (an "already set up" answer is fine).
        unsafe {
            let _ = windows::Win32::System::WinRT::RoInitialize(windows::Win32::System::WinRT::RO_INIT_MULTITHREADED);
        }
        let stream = InMemoryRandomAccessStream::new()?;
        let writer = DataWriter::CreateDataWriter(&stream)?;
        writer.WriteBytes(bytes)?;
        writer.StoreAsync()?.join()?;
        writer.FlushAsync()?.join()?;
        writer.DetachStream()?;
        stream.Seek(0)?;
        let decoder = BitmapDecoder::CreateAsync(&stream)?.join()?;
        // Windows OCR has a size limit: scale big pictures down (and turn them the right way up).
        let (w, h) = (decoder.OrientedPixelWidth()?, decoder.OrientedPixelHeight()?);
        let max = OcrEngine::MaxImageDimension()?;
        let transform = BitmapTransform::new()?;
        if w.max(h) > max {
            let scale = max as f64 / w.max(h) as f64;
            transform.SetScaledWidth(((w as f64 * scale) as u32).max(1))?;
            transform.SetScaledHeight(((h as f64 * scale) as u32).max(1))?;
            transform.SetInterpolationMode(BitmapInterpolationMode::Fant)?;
        }
        let bitmap = decoder
            .GetSoftwareBitmapTransformedAsync(
                BitmapPixelFormat::Bgra8,
                BitmapAlphaMode::Premultiplied,
                &transform,
                ExifOrientationMode::RespectExifOrientation,
                ColorManagementMode::DoNotColorManage,
            )?
            .join()?;
        // The Windows display languages first; if none of them has OCR installed, any language that has it.
        let engine = match OcrEngine::TryCreateFromUserProfileLanguages() {
            Ok(engine) => engine,
            Err(_) => {
                let langs = OcrEngine::AvailableRecognizerLanguages()?;
                if langs.Size()? == 0 {
                    return Err(windows::core::Error::new(
                        windows::core::HRESULT(0x80004005u32 as i32),
                        "Windows has no text recognition (OCR) language installed. Settings › Time & language › Language: add Optical character recognition to a language.",
                    ));
                }
                OcrEngine::TryCreateFromLanguage(&langs.GetAt(0)?)?
            }
        };
        let result = engine.RecognizeAsync(&bitmap)?.join()?;
        let lines = result.Lines()?;
        let mut out = Vec::new();
        for i in 0..lines.Size()? {
            out.push(lines.GetAt(i)?.Text()?.to_string());
        }
        Ok(out.join("\n"))
    };
    run().map_err(|e| e.message().to_string())
}

#[cfg(target_os = "macos")]
fn recognize(bytes: &[u8]) -> Result<String, String> {
    use objc2::{rc::autoreleasepool, AnyThread};
    use objc2_foundation::{NSArray, NSData, NSDictionary};
    use objc2_vision::{VNImageRequestHandler, VNRecognizeTextRequest, VNRequest, VNRequestTextRecognitionLevel};
    autoreleasepool(|_| {
        let data = NSData::with_bytes(bytes);
        let handler = VNImageRequestHandler::initWithData_options(VNImageRequestHandler::alloc(), &data, &NSDictionary::new());
        let request = VNRecognizeTextRequest::new();
        request.setRecognitionLevel(VNRequestTextRecognitionLevel::Accurate);
        request.setUsesLanguageCorrection(true);
        // English, Dutch, …: Vision picks the language per picture (macOS 13+).
        request.setAutomaticallyDetectsLanguage(true);
        let as_request: &VNRequest = &request;
        handler
            .performRequests_error(&NSArray::from_slice(&[as_request]))
            .map_err(|e| e.localizedDescription().to_string())?;
        let mut out = Vec::new();
        if let Some(results) = request.results() {
            for observation in results.iter() {
                if let Some(best) = observation.topCandidates(1).firstObject() {
                    out.push(best.string().to_string());
                }
            }
        }
        Ok(out.join("\n"))
    })
}

#[cfg(not(any(windows, target_os = "macos")))]
fn recognize(_bytes: &[u8]) -> Result<String, String> {
    Err("Text recognition isn't available on this system".into())
}
