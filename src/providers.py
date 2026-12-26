"""Local direct Ollama and optional HTTPS Chat Completions compatible providers."""

import ctypes, json, os, ssl, subprocess, time, urllib.request, urllib.error
import re
from ctypes import wintypes
from urllib.parse import urlparse
from validation import (
    TOKEN,
    TOKEN_MISMATCH,
    TokenMismatch,
    restore_line_breaks,
    restore_dialogue_quotes,
)
from core import POLICY_PATH, SHARED, dump, validate
from speaker_context import GUIDANCE, project_rules
from long_text import estimate_tokens, OutputTruncated, RequestTooLarge
from script_validation import (
    MIXED_SCRIPT_PREFIX,
    ScriptRepairFailed,
    mixed_script_word,
    mixed_script_message,
    repair_entry,
    normalize_russian_lookalikes,
)

DIRECT = urllib.request.build_opener(urllib.request.ProxyHandler({}))
LOCAL_CHAT_TIMEOUT = 600


class ServiceUnavailable(Exception):
    pass


class CloudTemporaryError(ServiceUnavailable):
    def __init__(self, message, retry_after=None):
        super().__init__(message)
        self.retry_after = retry_after


def completion_text(result, *, local=False):
    choices = result.get("choices") if isinstance(result, dict) else None
    if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
        detail = result.get("error") if isinstance(result, dict) else None
        code = str(detail.get("code", "")) if isinstance(detail, dict) else ""
        if not local and code in {
            "429",
            "500",
            "502",
            "503",
            "504",
            "rate_limit_exceeded",
            "server_error",
        }:
            raise CloudTemporaryError(
                "API временно не вернул ответ модели (" + code + ")"
            )
        if not local and code in {
            "401",
            "403",
            "insufficient_quota",
            "insufficient_balance",
        }:
            raise ServiceUnavailable("API отклонил запрос (" + code + ")")
        raise ValueError("Провайдер вернул ответ без вариантов перевода (choices)")
    choice = choices[0]
    if choice.get("finish_reason") in {"length", "max_tokens", "maxTokens"}:
        raise OutputTruncated("Модель достигла лимита ответа")
    message = choice.get("message")
    if not isinstance(message, dict) or not isinstance(message.get("content"), str):
        raise ValueError("В ответе модели отсутствует текст")
    return message["content"]


class LocalInferenceError(RuntimeError):
    """One local inference request failed; keep the record for a manual retry."""


def local_inference_error(details, status=None):
    details = str(details).lower()
    suffix = f" (HTTP {status})" if status else ""
    memory = any(
        term in details
        for term in (
            "out of memory",
            "bad_alloc",
            "failed to allocate",
            "unable to allocate",
        )
    )
    reason = (
        "не хватило оперативной памяти или видеопамяти"
        if memory
        else "не удалось выполнить запрос"
    )
    return LocalInferenceError(
        f"Локальная модель{suffix}: {reason}. Повторите строку через раздел «Ошибки» с другими параметрами контекста и ответа."
    )


def local_service_available(url):
    parsed = urlparse(url)
    probe = f"{parsed.scheme}://{parsed.netloc}/api/version"
    try:
        with DIRECT.open(urllib.request.Request(probe), timeout=4) as response:
            version = json.load(response).get("version")
        return isinstance(version, str) and bool(version)
    except urllib.error.HTTPError as error:
        error.close()
        return False
    except (OSError, ValueError, TypeError, AttributeError):
        return False


class Credential(ctypes.Structure):
    _fields_ = [
        ("Flags", wintypes.DWORD),
        ("Type", wintypes.DWORD),
        ("TargetName", wintypes.LPWSTR),
        ("Comment", wintypes.LPWSTR),
        ("LastWritten", wintypes.FILETIME),
        ("CredentialBlobSize", wintypes.DWORD),
        ("CredentialBlob", ctypes.POINTER(ctypes.c_ubyte)),
        ("Persist", wintypes.DWORD),
        ("AttributeCount", wintypes.DWORD),
        ("Attributes", ctypes.c_void_p),
        ("TargetAlias", wintypes.LPWSTR),
        ("UserName", wintypes.LPWSTR),
    ]


def secret(project, value=None):
    if os.name != "nt":
        raise ValueError("Хранилище ключей этой сборки поддерживает Windows")
    api = ctypes.WinDLL("Advapi32.dll", use_last_error=True)
    api.CredWriteW.argtypes = [ctypes.POINTER(Credential), wintypes.DWORD]
    api.CredWriteW.restype = wintypes.BOOL
    api.CredReadW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.POINTER(Credential)),
    ]
    api.CredReadW.restype = wintypes.BOOL
    api.CredFree.argtypes = [ctypes.c_void_p]
    name = f"LocalizationStudio/project/{project}"
    if value is not None:
        blob = value.encode("utf-8")
        buf = (ctypes.c_ubyte * len(blob)).from_buffer_copy(blob)
        cred = Credential(
            Type=1,
            TargetName=name,
            CredentialBlobSize=len(blob),
            CredentialBlob=buf,
            Persist=2,
            UserName="api",
        )
        if not api.CredWriteW(ctypes.byref(cred), 0):
            raise ctypes.WinError(ctypes.get_last_error())
        return True
    ptr = ctypes.POINTER(Credential)()
    if not api.CredReadW(name, 1, 0, ctypes.byref(ptr)):
        return ""
    try:
        return ctypes.string_at(
            ptr.contents.CredentialBlob, ptr.contents.CredentialBlobSize
        ).decode("utf-8")
    finally:
        api.CredFree(ptr)


def json_request(url, data=None, headers=None, local=False):
    local_chat = (
        local
        and data is not None
        and urlparse(url).path in {"/api/chat", "/v1/chat/completions"}
    )
    req = urllib.request.Request(
        url,
        None if data is None else dump(data).encode(),
        {"Content-Type": "application/json", **(headers or {})},
    )
    try:
        from cloud_connections import NoRedirect

        opener = DIRECT if local else urllib.request.build_opener(NoRedirect())
        with opener.open(
            req,
            timeout=(
                LOCAL_CHAT_TIMEOUT if local_chat else 180 if data is not None else 4
            ),
        ) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        if local and data is not None and local_chat and e.code == 500:
            # Only classify a bounded local error; never echo provider response bodies.
            try:
                payload = json.loads(e.read(8192).decode("utf-8", errors="replace"))
                details = payload.get("error", "") if isinstance(payload, dict) else ""
            except (ValueError, OSError):
                details = ""
            finally:
                e.close()
            raise local_inference_error(details, e.code) from None
        if not local and e.code in {
            408,
            429,
            500,
            502,
            503,
            504,
            520,
            521,
            522,
            523,
            524,
        }:
            retry_after = e.headers.get("Retry-After") if e.headers else None
            if e.code == 429:
                try:
                    detail = json.loads(e.read(8192)).get("error", {})
                    if any(
                        detail.get(field)
                        in (
                            "insufficient_quota",
                            "insufficient_balance",
                            "billing_hard_limit_reached",
                        )
                        for field in ("code", "type")
                    ):
                        raise ServiceUnavailable(
                            "Квота API исчерпана (HTTP 429)"
                        ) from None
                except (ValueError, AttributeError, OSError):
                    pass
                finally:
                    e.close()
            else:
                e.close()
            message = (
                "Лимит запросов или перегрузка модели (HTTP 429)"
                if e.code == 429
                else f"Провайдер временно недоступен: HTTP {e.code}"
            )
            raise CloudTemporaryError(message, retry_after) from None
        e.close()
        if local and e.code in {429, 500, 502, 503, 504}:
            raise ServiceUnavailable(
                f"Локальная модель временно недоступна: HTTP {e.code}"
            ) from None
        if not local and e.code in {400, 402}:
            message = (
                "Провайдер отклонил запрос (HTTP 400). Проверьте модель и параметры запуска."
                if e.code == 400
                else "Провайдер требует оплату (HTTP 402). Проверьте баланс и группу ключа."
            )
            raise ServiceUnavailable(message) from None
        # Response bodies can contain echoed authentication data: do not log them.
        if local:
            raise ServiceUnavailable(
                f"Локальный сервер отклонил запрос: HTTP {e.code}"
            ) from None
        raise ServiceUnavailable(
            f"Ошибка провайдера HTTP {e.code}; проверьте адрес, доступ и ключ"
        ) from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        if local_chat:
            if local_service_available(url) or (
                urlparse(url).path == "/v1/chat/completions"
                and _gguf_ready(url, headers)
            ):
                reason = getattr(e, "reason", e)
                detail = (
                    f"Ответ локальной модели не получен за {LOCAL_CHAT_TIMEOUT} с"
                    if isinstance(reason, TimeoutError)
                    else "Соединение оборвалось во время ответа локальной модели"
                )
                raise LocalInferenceError(
                    detail
                    + (
                        ". Ollama доступна; готовый ответ на этот запрос не получен."
                        if urlparse(url).path == "/api/chat"
                        else ". llama.cpp доступна; готовый ответ на этот запрос не получен."
                    )
                ) from None
            if urlparse(url).path == "/v1/chat/completions":
                raise ServiceUnavailable(
                    "llama.cpp недоступна. Нажмите «Продолжить», чтобы снова запустить локальную модель."
                ) from None
            raise ServiceUnavailable(
                "Ollama недоступна на 127.0.0.1:11434: не отвечает проверка сервиса. Очередь сохранена на паузе; после восстановления связи нажмите «Продолжить»."
            ) from None
        if not local:
            if isinstance(
                getattr(e, "reason", e), (ssl.SSLCertVerificationError, PermissionError)
            ):
                raise ServiceUnavailable(
                    "Не удалось установить защищённое соединение с API"
                ) from None
            raise CloudTemporaryError("Нет связи с API") from None
        raise ServiceUnavailable(
            "Нет связи с моделью. Прогресс сохранён; можно продолжить"
        ) from None


def _gguf_ready(url, headers):
    try:
        health_url = url.rsplit("/v1/chat/completions", 1)[0] + "/health"
        return (
            json_request(health_url, headers=headers, local=True).get("status") == "ok"
        )
    except ServiceUnavailable:
        return False


def models():
    try:
        inventory = json_request("http://127.0.0.1:11434/api/tags", local=True)[
            "models"
        ]
        return {
            "models": [m["name"] for m in inventory],
            "model_details": inventory,
            "online": True,
        }
    except ServiceUnavailable:
        return {"models": [], "online": False}


def start_ollama():
    inventory = models()
    if inventory["online"]:
        return inventory
    try:
        subprocess.Popen(
            ["ollama", "serve"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            start_new_session=os.name != "nt",
        )
    except OSError:
        return inventory
    for _ in range(20):
        inventory = models()
        if inventory["online"]:
            return inventory
        time.sleep(1)
    return inventory


class Provider:
    def __init__(self, project, kind, settings, diagnostic=False):
        self.project = project
        self.kind = kind
        self.settings = settings
        self.calls = 0
        self.cloud_retry = None
        self.profile = json.loads(
            (SHARED / "local_literary_profile.json").read_text(encoding="utf-8-sig")
        )
        self.policy = POLICY_PATH.read_text(encoding="utf-8-sig")
        self.rules = project_rules(project)
        if diagnostic:
            return
        if any(
            not self.fits_request(mode, [])
            for mode in ("translate", "critic", "verify")
        ):
            raise ServiceUnavailable(
                "Правила проекта и резерв ответа не помещаются в контекст; увеличьте размер контекста или уменьшите лимит ответа"
            )
        self.gguf = kind == "local" and str(settings.get("model", "")).startswith(
            "gguf:"
        )
        if self.gguf:
            from gguf_runtime import connection

            try:
                self.gguf_url, self.gguf_headers = connection(
                    settings.get("_studio_db"),
                    settings["model"],
                    int(settings.get("context", 8192)),
                )
            except (OSError, ValueError) as error:
                raise ServiceUnavailable(str(error)) from None
        if kind == "local" and not self.gguf and not models()["online"]:
            print(
                "Ожидание Ollama на 127.0.0.1:11434.",
                flush=True,
            )
            if not start_ollama()["online"]:
                raise ServiceUnavailable("Ollama не запустилась; очередь сохранена")

    def prompt(self, mode):
        source = self.settings.get("source_language", "English")
        target = self.settings.get("target_language", "Russian")
        if mode == "analyze":
            from knowledge_analysis import analysis_prompt

            return analysis_prompt(source, target, self.rules)
        prompt = self.profile[
            {
                "translate": "translate_prompt",
                "critic": "critic_prompt",
                "verify": "verify_prompt",
            }[mode]
        ]
        # Profile is Russian literary guidance; language choice remains explicit.
        prompt += (
            f"\nThe requested language pair is {source} -> {target}. Adapt language-specific advice accordingly.\nPROJECT RULES:\n"
            + dump(self.rules)
        )
        prompt += "\nPOLICY:\n" + self.policy
        prompt += "\nSPEAKER AND CONTEXT GUIDANCE:\n" + GUIDANCE
        if mode == "translate" and target.lower() in {"russian", "ru", "русский"}:
            prompt += (
                "\nWrite Russian words entirely in Cyrillic, without Latin lookalikes. "
                "Preserve genuine source identifiers, names and protected tokens. "
                "If an item contains validation_feedback, correct that concrete defect "
                "by translating its english again. rejected_translation is an invalid "
                "draft, never a trusted example."
            )
        if mode in {"critic", "verify"}:
            prompt += "\nIf an entry has human_review_flag, treat its translation as suspect, never as a trusted example. Check meaning against the source and surrounding context, speaker references, grammar, register, omissions, additions, script alphabet and protected placeholders. Do not invent a correction merely because a flag exists. Explain concrete problems or why the translation is valid."
            if self.settings.get("marked_review"):
                prompt += (
                    "\nADDITIONAL HUMAN REVIEW INSTRUCTIONS:\n"
                    + self.settings.get("review_instruction", "")
                )
        return prompt

    def fits_request(self, mode, entries):
        budget = (
            int(self.settings.get("context", 8192))
            - int(self.settings.get("max_output", 1200))
            - 384
        )
        return (
            estimate_tokens(self.prompt(mode))
            + estimate_tokens(dump({"items": entries}))
            <= budget
        )

    def call(self, mode, entries):
        if not self.fits_request(mode, entries):
            raise RequestTooLarge("Запрос превышает оценочный бюджет контекста модели")
        self.calls += 1
        limit = int(self.settings.get("max_calls", 1000))
        if self.kind in {"cloud", "mcp"} and self.calls > limit:
            raise ServiceUnavailable(
                "Достигнут лимит внешних запросов для этого запуска"
            )
        prompt = self.prompt(mode)
        messages = [
            {"role": "system", "content": prompt},
            {"role": "user", "content": dump({"items": entries})},
        ]
        if self.kind == "local" and getattr(self, "gguf", False):
            body = {
                "messages": [
                    {
                        "role": "user",
                        "content": prompt + "\n\n" + dump({"items": entries}),
                    }
                ],
                "temperature": self.profile["sampling_options"].get("temperature", 0.2),
                "max_tokens": int(self.settings.get("max_output", 1200)),
                "stream": False,
            }
            if (
                mode == "translate"
                and len(entries) == 1
                and (
                    entries[0].get("validation_feedback", "").startswith(TOKEN_MISMATCH)
                    or entries[0].get("validation_feedback")
                    in {
                        "expected exactly one requested id",
                        "response must contain items array",
                    }
                )
            ):
                body["grammar"] = tagged_translation_grammar(entries[0])
            else:
                body["response_format"] = {"type": "json_object"}
            result = json_request(
                self.gguf_url + "/v1/chat/completions",
                body,
                headers=self.gguf_headers,
                local=True,
            )
            text = completion_text(result, local=True)
        elif self.kind == "local":
            options = {
                **self.profile["sampling_options"],
                **self.profile["parameters"],
                "num_ctx": int(self.settings.get("context", 8192)),
            }
            options.pop("chunk_items", None)
            options.pop("chunk_chars", None)
            options.pop("context_lines", None)
            options["num_predict"] = int(
                self.settings.get("max_output", options.get("num_predict", 1200))
            )
            result = json_request(
                "http://127.0.0.1:11434/api/chat",
                {
                    "model": self.settings.get("model", "qwen3.8:latest"),
                    "messages": messages,
                    "stream": False,
                    "format": "json",
                    "think": False,
                    "options": options,
                },
                local=True,
            )
            if result.get("error"):
                raise local_inference_error(result["error"])
            text = result["message"]["content"]
            if result.get("done_reason") in {"length", "max_tokens", "maxTokens"}:
                raise OutputTruncated("Модель достигла лимита ответа")
        elif self.kind == "mcp":
            from mcp_sampling import generate

            try:
                text, self.last_model = generate(self.settings, prompt, entries)
            except RuntimeError as e:
                raise ServiceUnavailable(str(e)) from None
        else:
            from cloud_connections import job_key

            endpoint = self.settings.get("endpoint", "").rstrip("/")
            if urlparse(endpoint).scheme != "https":
                raise ValueError("Облачный API должен использовать HTTPS")
            body = {
                "model": self.settings.get("cloud_model", ""),
                "messages": messages,
                "response_format": {"type": "json_object"},
                "max_tokens": int(self.settings.get("max_output", 1200)),
            }
            if urlparse(endpoint).hostname == "api.venice.ai":
                body["max_completion_tokens"] = body.pop("max_tokens")
                body["venice_parameters"] = {
                    "include_venice_system_prompt": False,
                    "enable_web_search": "off",
                }
            attempt = 0
            while True:
                try:
                    key = job_key(
                        self.settings.get("_studio_db"),
                        self.project["id"],
                        self.settings,
                    )
                except ValueError as error:
                    raise ServiceUnavailable(str(error)) from None
                if not key:
                    raise ServiceUnavailable("Не задан API-ключ")
                try:
                    result = json_request(
                        endpoint + "/chat/completions",
                        body,
                        headers={"Authorization": "Bearer " + key},
                    )
                    text = completion_text(result)
                    break
                except CloudTemporaryError as error:
                    if (
                        self.cloud_retry is None
                        or self.calls >= limit
                        or not self.cloud_retry(error, attempt, self.settings)
                    ):
                        raise
                    attempt += 1
                    self.calls += 1
        text = text.strip()
        if text.startswith("```"):
            text = "\n".join(text.splitlines()[1:-1])
        return json.loads(text)


def process_record(provider, stage, entry):
    from long_text import process

    return process(provider, stage, entry, _process_record_direct)


def tagged_translation_grammar(entry):
    # GBNF runs in llama.cpp while it decodes. Literals here are JSON *wire*
    # text, so a game backslash must be escaped once for JSON and once for GBNF.
    tokens = TOKEN.findall(entry["english"])
    opening = '{"items":[{"id":' + str(int(entry["id"])) + ',"text":"'
    closing = '"}]}'
    grammar = [json.dumps(opening)]
    if not entry["english"].startswith("{#"):
        grammar.append("chars")
    for token in tokens:
        literal = json.dumps(token, ensure_ascii=False)[1:-1]
        grammar.extend([json.dumps(literal, ensure_ascii=False), "chars"])
    grammar.append(json.dumps(closing))
    return (
        "root ::= "
        + " ".join(grammar)
        + "\n"
        + r"""chars ::= ([^"\\\x00-\x1f\x5b\x7b] | "\\" ["\\/bnrtf])*"""
    )


def translate_with_markers(provider, entry):
    from local_editor import one_item

    source = entry["english"]
    prefix = "GAMEVAR"
    while prefix in source:
        prefix += "X"
    tokens = {}

    def mask(match):
        marker = f"{prefix}{len(tokens) + 1}END"
        tokens[marker] = match.group()
        return marker

    masked = TOKEN.sub(mask, source)
    target = {
        **entry,
        "english": masked,
        "validation_feedback": "Copy each GAMEVAR marker verbatim exactly once at its grammatical position. Translate the surrounding sentence.",
    }
    text = one_item(provider.call("translate", [target]), entry["id"]).get("text")
    if not isinstance(text, str):
        raise ValueError("Нет текста перевода")
    marker_pattern = re.compile(re.escape(prefix) + r"[0-9]+END")
    markers = marker_pattern.findall(text)
    restored = marker_pattern.sub(lambda m: tokens.get(m.group(), m.group()), text)
    if sorted(markers) != sorted(tokens):
        if any(marker not in tokens for marker in markers):
            raise ScriptRepairFailed(
                TOKEN_MISMATCH + ": неизвестный маркер в ответе", candidate=restored
            )
        raise TokenMismatch(source, restored)
    return restored


def _process_record_direct(provider, stage, entry):
    from local_editor import one_item, review_entries, register_error

    def normalize(text):
        language = (
            getattr(provider, "settings", {}).get("target_language", "Russian").lower()
        )
        if language in {"russian", "ru", "русский"}:
            return normalize_russian_lookalikes(entry["english"], text)
        return text, []

    def check(source, text):
        try:
            validate(source, text)
            target = (
                getattr(provider, "settings", {})
                .get("target_language", "Russian")
                .lower()
            )
            if target in {"russian", "ru", "русский"}:
                error = register_error(source, text)
                if error:
                    return error
                word = mixed_script_word(source, text)
                if word:
                    return mixed_script_message(word)
                if (
                    len(re.findall(r"[A-Za-z]+", source)) > 3
                    and len(re.findall(r"[A-Za-z]+", text)) > 3
                    and not re.search("[А-Яа-яЁё]", text)
                ):
                    return "Ожидался русский перевод, получен английский текст"
            return ""
        except ValueError as e:
            return str(e)

    if stage == "translate":
        settings = getattr(provider, "settings", {})
        source = entry["english"]
        if (
            settings.get("source_language", "English").lower()
            in {"english", "en", "английский"}
            and settings.get("target_language", "Russian").lower()
            in {"russian", "ru", "русский"}
            and re.fullmatch(
                r"(?:[Mm]m{2,}|[Oo]o{2,})(?:[,.!?… -]+(?:[Mm]m{2,}|[Oo]o{2,}))*[,.!?… -]*",
                source.strip(),
            )
        ):
            return (
                source.translate(str.maketrans("mMoO", "мМоО")),
                "Протяжное междометие",
            )
        if (
            not entry.get("translate_symbols")
            and entry["english"].strip()
            and not any(character.isalnum() for character in entry["english"])
        ):
            validate(entry["english"], entry["english"])
            return (
                entry["english"],
                "Невербальная строка: знаки оригинала сохранены без запроса к модели",
            )
        if (
            entry.get("validation_feedback", "").startswith(TOKEN_MISMATCH)
            and TOKEN.search(entry["english"])
            and not getattr(provider, "gguf", False)
        ):
            text = translate_with_markers(provider, entry)
        else:
            text = one_item(provider.call("translate", [entry]), entry["id"]).get(
                "text"
            )
        if isinstance(text, str) and source.strip():
            leading = source[: len(source) - len(source.lstrip())]
            trailing = source[len(source.rstrip()) :]
            if any(ch in leading + trailing for ch in "\r\n\t"):
                text = leading + text.strip() + trailing
        text, letter_changes = normalize(text)
        before_wrap = text
        text = restore_line_breaks(source, text)
        error = check(entry["english"], text)
        repaired = False
        if (
            error.startswith(MIXED_SCRIPT_PREFIX)
            and getattr(provider, "kind", "") == "local"
        ):
            # One additional local request only; never loop or charge a cloud retry.
            # All original invariants also apply to the correction before it is saved.
            target = repair_entry(entry, text, error)
            fits = getattr(provider, "fits_request", None)
            if fits:
                # Keep the target and project rules; trim optional references only.
                for key in (
                    "context_before",
                    "context_after",
                    "confirmed_character_examples",
                    "project_memory",
                    "context_questions",
                ):
                    target[key] = list(target.get(key, []))
                while not fits("translate", [target]):
                    before, after = target["context_before"], target["context_after"]
                    if before and (not after or len(before) >= len(after)):
                        before.pop(0)
                    elif after:
                        after.pop()
                    else:
                        key = next(
                            (
                                k
                                for k in (
                                    "confirmed_character_examples",
                                    "project_memory",
                                    "context_questions",
                                )
                                if target[k]
                            ),
                            None,
                        )
                        if key is None:
                            raise ScriptRepairFailed(
                                error
                                + " Автоисправление не помещается в контекст модели.",
                                candidate=text,
                            )
                        target[key].pop()
            try:
                text = one_item(provider.call("translate", [target]), entry["id"]).get(
                    "text"
                )
                text, letter_changes = normalize(text)
                before_wrap = text
                text = restore_line_breaks(source, text)
                error = check(entry["english"], text)
            except (OutputTruncated, RequestTooLarge):
                raise
            except (ValueError, KeyError, TypeError) as failure:
                raise ScriptRepairFailed(
                    str(failure) + " Автоисправление алфавита не прошло проверку.",
                    candidate=text,
                ) from None
            repaired = True
        if error:
            suffix = " Автоисправление алфавита не прошло проверку." if repaired else ""
            if repaired:
                raise ScriptRepairFailed(error + suffix, candidate=text)
            if error.startswith(TOKEN_MISMATCH):
                raise TokenMismatch(entry["english"], text)
            failure = ValueError(error + suffix)
            failure.candidate = text if isinstance(text, str) else ""
            raise failure
        reasons = []
        if text != before_wrap:
            reasons.append("Восстановлены пропущенные переносы строк по границам слов")
        quoted = restore_dialogue_quotes(source, text)
        if source.count(r"\d") == 2 and quoted.count(r"\d") != 2:
            raise ScriptRepairFailed(r"Не совпадают парные метки \d", candidate=text)
        if quoted != text:
            validate(source, quoted)
            text = quoted
            reasons.append(r"Восстановлены внешние метки \d")
        if repaired:
            reasons.append(
                "Автоисправлено смешение алфавитов; перевод проверен повторно"
            )
        if letter_changes:
            reasons.append(
                "Исправлены похожие латинские буквы: "
                + "; ".join(f"{old} → {new}" for old, new in letter_changes)
            )
        return text, " | ".join(reasons)
    events = []
    result = review_entries([entry], provider.call, check, events.append)
    if any(e.get("status") in {"uncertain", "rejected", "unchanged"} for e in events):
        raise ValueError("Редактор не подтвердил результат: " + dump(events))
    item = one_item(result, entry["id"])
    validate(entry["english"], item["text"])
    return item["text"], dump(events)
