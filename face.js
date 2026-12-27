// Only numerical descriptors leave the device. Do not persist images or probes.
window.FaceCapture = (() => {
  let loading;
  function load() {
    return (loading ??= Promise.all(
      [
        faceapi.nets.tinyFaceDetector,
        faceapi.nets.faceLandmark68Net,
        faceapi.nets.faceRecognitionNet,
      ].map((net) => net.loadFromUri("/models")),
    ).catch(() => {
      loading = null;
      throw Error("Face models unavailable. Use manual attendance.");
    }));
  }
  async function descriptors(source) {
    await load();
    const faces = await faceapi
      .detectAllFaces(
        source,
        new faceapi.TinyFaceDetectorOptions({
          inputSize: 320,
          scoreThreshold: 0.55,
        }),
      )
      .withFaceLandmarks()
      .withFaceDescriptors();
    return faces.map((face) => Array.from(face.descriptor));
  }
  async function photo(file) {
    if (
      !file ||
      !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      file.size > 8000000
    )
      throw Error("Choose a JPEG, PNG or WebP under 8 MB.");
    const image = await createImageBitmap(file);
    try {
      const canvas = document.createElement("canvas"),
        scale = Math.min(1, 640 / Math.max(image.width, image.height));
      canvas.width = image.width * scale;
      canvas.height = image.height * scale;
      canvas
        .getContext("2d")
        .drawImage(image, 0, 0, canvas.width, canvas.height);
      try {
        const found = await descriptors(canvas);
        if (found.length !== 1)
          throw Error("Choose a clear photo of exactly one person.");
        return found[0];
      } finally {
        canvas.width = canvas.height = 0;
      }
    } finally {
      image.close();
    }
  }
  let generation = 0;
  function stop() {
    generation++;
    const video = document.querySelector("video");
    video.srcObject?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  }
  async function start() {
    stop();
    const ticket = generation;
    await load();
    if (!navigator.mediaDevices?.getUserMedia)
      throw Error("Use HTTPS or localhost and allow camera access.");
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user" },
      audio: false,
    });
    if (ticket !== generation || document.hidden) {
      stream.getTracks().forEach((t) => t.stop());
      throw Error("Camera stopped.");
    }
    const video = document.querySelector("video");
    video.srcObject = stream;
    try {
      await video.play();
    } catch (e) {
      stop();
      throw e;
    }
  }
  window.addEventListener("pagehide", stop);
  return { load, photo, start, stop, descriptors };
})();
