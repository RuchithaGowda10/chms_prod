"""core/api/idempotency.py — a change sent twice is made once.

A view that uses OnceOnly answers a repeated POST / PATCH / PUT / DELETE with the first answer instead of doing the work again. A repeat is either
the same Idempotency-Key header from the same user (kept for a day), or, with no header, the same user sending the same method, path and body
within a few seconds (a double click, a network retry). While the first is still running a repeat gets 409. A failed change is not kept, so it can
be tried again. Redis holds the keys; when Redis cannot be reached the check is skipped and the change goes through."""
import hashlib
import json
import logging

from django.conf import settings
from django.core.serializers.json import DjangoJSONEncoder
from rest_framework.response import Response

from core.api.response import error

logger = logging.getLogger(__name__)

KEY_TTL, SAME_BODY_TTL, RUNNING_TTL = 24 * 3600, 8, 60
RUNNING = "running"


def _redis():
    import redis
    return redis.Redis.from_url(settings.REDIS_URL, decode_responses=True, socket_connect_timeout=0.3, socket_timeout=0.5)


class _Repeat(Exception):
    def __init__(self, response):
        self.response = response


class OnceOnly:
    """Mix into an APIView before APIView: `class V(OnceOnly, APIView)`."""
    once_only_prefix = "once"
    repeated = False                                            # True when this answer is the kept answer to an earlier, identical change

    def _once_key(self, request):
        user = getattr(request.user, "pk", None)
        if user is None:
            return None, None
        header = (request.headers.get("Idempotency-Key") or "").strip()[:100]
        if header:
            raw, ttl = f"{user}|key|{header}", KEY_TTL
        else:
            try:
                body = json.dumps(request.data, sort_keys=True, cls=DjangoJSONEncoder, default=str)
            except (TypeError, ValueError):
                return None, None
            raw, ttl = f"{user}|{request.method}|{request.get_full_path()}|{body}", SAME_BODY_TTL
        return f"{self.once_only_prefix}:{getattr(request, 'hospital_db', '')}:{hashlib.sha256(raw.encode()).hexdigest()}", ttl

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)              # signed in and allowed first: a refused request is never kept
        self._once = None
        if request.method in ("GET", "HEAD", "OPTIONS"):
            return
        key, ttl = self._once_key(request)
        if key is None:
            return
        try:
            r = _redis()
            if r.set(key, RUNNING, nx=True, ex=RUNNING_TTL):
                self._once = (key, ttl)
                return
            kept = r.get(key)
        except Exception as exc:                                # Redis down: let the change through
            logger.warning("idempotency check skipped: %s", exc)
            return
        if kept is None or kept == RUNNING:
            raise _Repeat(error("This change is already being made. Wait a moment and look again.", status=409))
        first = json.loads(kept)
        raise _Repeat(Response(first["data"], status=first["status"]))

    def handle_exception(self, exc):
        if isinstance(exc, _Repeat):
            self.repeated = True
            return exc.response
        return super().handle_exception(exc)

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        once = getattr(self, "_once", None)
        if once:
            key, ttl = once
            self._once = None
            try:
                r = _redis()
                if response.status_code < 400 and isinstance(response, Response):
                    r.set(key, json.dumps({"status": response.status_code, "data": response.data}, cls=DjangoJSONEncoder), ex=ttl)
                else:
                    r.delete(key)
            except Exception as exc:
                logger.warning("idempotency store skipped: %s", exc)
        return response
