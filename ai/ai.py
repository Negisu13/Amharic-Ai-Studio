"""CLI bridge: reads JSON from stdin, writes JSON to stdout.
modes: text | tts | dialogue | image | video | transcribe
"""
import asyncio, base64, json, sys, os

sys.path.insert(0, os.path.dirname(__file__))


def _read(path):
    with open(path, "rb") as f:
        return f.read()


def _write(path, data):
    with open(path, "wb") as f:
        f.write(data)


async def main():
    req = json.loads(sys.stdin.read())
    mode = req.get("mode")
    if mode == "text":
        from openai import OpenAI
        client = OpenAI()
        r = client.responses.create(
            model=req.get("model", os.environ.get("STUDIO_TEXT_MODEL", "gemini_3_flash")),
            instructions=req.get("system", ""),
            input=req["prompt"],
        )
        print(json.dumps({"text": r.output_text}))
    elif mode == "transcribe":
        # Best effort: send the audio file to a multimodal model.
        from openai import OpenAI
        client = OpenAI()
        data = base64.b64encode(_read(req["file"])).decode()
        mime = req.get("mime", "audio/mpeg")
        r = client.responses.create(
            model=req.get("model", os.environ.get("STUDIO_TEXT_MODEL", "gemini_3_flash")),
            instructions=req.get("system", ""),
            input=[{
                "role": "user",
                "content": [
                    {"type": "input_text", "text": req["prompt"]},
                    {"type": "input_file", "filename": os.path.basename(req["file"]), "file_data": f"data:{mime};base64,{data}"},
                ],
            }],
        )
        print(json.dumps({"text": r.output_text}))
    elif mode == "vision":
        # describe an uploaded image (evidence photo) with a multimodal model
        from openai import OpenAI
        client = OpenAI()
        data = base64.b64encode(_read(req["file"])).decode()
        mime = req.get("mime", "image/jpeg")
        r = client.responses.create(
            model=req.get("model", os.environ.get("STUDIO_TEXT_MODEL", "gemini_3_flash")),
            instructions=req.get("system", ""),
            input=[{"role": "user", "content": [
                {"type": "input_text", "text": req["prompt"]},
                {"type": "input_image", "image_url": f"data:{mime};base64,{data}"},
            ]}],
        )
        print(json.dumps({"text": r.output_text}))
    elif mode == "tts":
        from generate_audio import generate_audio
        data = await generate_audio(req["text"], voice=req.get("voice", "kore"))
        _write(req["out"], data)
        print(json.dumps({"ok": True, "bytes": len(data)}))
    elif mode == "dialogue":
        from generate_audio import generate_dialogue
        data = await generate_dialogue(req["lines"])
        _write(req["out"], data)
        print(json.dumps({"ok": True, "bytes": len(data)}))
    elif mode == "image":
        from generate_image import generate_image
        kw = {}
        if req.get("image"):
            kw["image_bytes"] = _read(req["image"])
            kw["image_media_type"] = req.get("image_mime", "image/png")
        data = await generate_image(req["prompt"], aspect_ratio=req.get("aspect_ratio", "9:16"),
                                    model=req.get("model", "nano_banana_2"), **kw)
        _write(req["out"], data)
        print(json.dumps({"ok": True, "bytes": len(data)}))
    elif mode == "video":
        from generate_video import generate_video
        kw = {}
        if req.get("image"):
            kw["image_bytes"] = _read(req["image"])
            kw["image_media_type"] = req.get("image_mime", "image/png")
        data = await generate_video(req["prompt"], aspect_ratio="9:16", duration=int(req.get("duration", 8)),
                                    audio=False, model=req.get("model", "veo_3_1_fast"), **kw)
        _write(req["out"], data)
        print(json.dumps({"ok": True, "bytes": len(data)}))
    else:
        raise SystemExit("bad mode")


asyncio.run(main())
