package com.dha.harness;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * One-shot grants with an explicit risk tier. Only the local approval UI may call
 * allow(); a remote route can never approve its own request.
 */
public final class RemoteGrant {
    public static final String RISK_READ = "read";
    public static final String RISK_WRITE = "write";
    public static final String RISK_DANGER = "danger";

    private static final long TTL_MS = 120000L;
    private static final Map<String, String> RISKS = new HashMap<>();

    static {
        RISKS.put("phone.status", RISK_READ);
        RISKS.put("phone.tree", RISK_READ);
        RISKS.put("phone.screenshot", RISK_READ);
        RISKS.put("phone.tap", RISK_WRITE);
        RISKS.put("phone.swipe", RISK_WRITE);
        RISKS.put("phone.key", RISK_WRITE);
        RISKS.put("phone.type", RISK_WRITE);
        RISKS.put("phone.click", RISK_WRITE);
        RISKS.put("phone.launch", RISK_DANGER);
    }

    private final Map<String, Request> requests = new HashMap<>();

    /** Null for anything outside the whitelist; callers must reject it. */
    public static String riskOf(String action) {
        return action == null ? null : RISKS.get(action);
    }

    private static final class Request {
        final String peer;
        final String action;
        final String risk;
        final String detail;
        final long expires;
        boolean allowed;
        Request(String peer, String action, String risk, String detail, long now) {
            this.peer = peer; this.action = action; this.risk = risk;
            this.detail = detail; this.expires = now + TTL_MS;
        }
    }

    public synchronized String request(String peer, String action, String detail, long now) {
        if (peer == null || peer.trim().isEmpty() || peer.length() > 128)
            throw new IllegalArgumentException("Invalid peer");
        String risk = riskOf(action);
        if (risk == null) throw new IllegalArgumentException("Unsupported action");
        String note = detail == null ? "" : detail.trim();
        if (note.length() > 400) note = note.substring(0, 400);
        expire(now);
        if (requests.size() >= 16) throw new IllegalStateException("Too many approvals");
        String id = UUID.randomUUID().toString();
        requests.put(id, new Request(peer.trim(), action, risk, note, now));
        return id;
    }

    public synchronized boolean allow(String id, long now) {
        expire(now);
        Request request = requests.get(id);
        if (request == null || request.allowed) return false;
        request.allowed = true;
        return true;
    }

    public synchronized boolean consume(String id, String peer, String action, long now) {
        expire(now);
        Request request = requests.get(id);
        if (request == null || !request.allowed || !request.peer.equals(peer)
                || !request.action.equals(action)) return false;
        requests.remove(id);
        return true;
    }

    public synchronized boolean withdraw(String id) {
        return requests.remove(id) != null;
    }

    public synchronized String risk(String id) {
        Request request = requests.get(id);
        return request == null ? null : request.risk;
    }

    public synchronized String detail(String id) {
        Request request = requests.get(id);
        return request == null ? null : request.detail;
    }

    public synchronized int revoke(String peer) {
        int removed = 0;
        Iterator<Request> iterator = requests.values().iterator();
        while (iterator.hasNext()) {
            if (iterator.next().peer.equals(peer)) { iterator.remove(); removed++; }
        }
        return removed;
    }

    private void expire(long now) {
        Iterator<Request> iterator = requests.values().iterator();
        while (iterator.hasNext()) if (iterator.next().expires <= now) iterator.remove();
    }
}
