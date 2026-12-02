package com.dha.harness;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Arrays;
import java.util.Locale;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * The pairing handshake primitives.
 *
 * Both ends exchange an uncompressed P-256 point (65 bytes, 0x04 || X || Y). The
 * shared secret never leaves either side; the bearer token that the remote API
 * checks is derived from it plus both nonces, so a token is only useful for the
 * one computer that completed the handshake.
 */
final class PairingCrypto {
    private static final String CURVE = "secp256r1";
    private static final String HMAC = "HmacSHA256";

    private PairingCrypto() {
    }

    static KeyPair generate() throws GeneralSecurityException {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec(CURVE), new SecureRandom());
        return generator.generateKeyPair();
    }

    static PrivateKey importPrivate(byte[] pkcs8) throws GeneralSecurityException {
        return KeyFactory.getInstance("EC").generatePrivate(new PKCS8EncodedKeySpec(pkcs8));
    }

    static PublicKey importPublic(String rawBase64, ECParameterSpec parameters) throws GeneralSecurityException {
        return importRaw(decode(rawBase64, 65), parameters);
    }

    private static PublicKey importRaw(byte[] raw, ECParameterSpec parameters) throws GeneralSecurityException {
        if (raw == null || raw.length != 65 || raw[0] != 4) {
            throw new GeneralSecurityException("bad public key");
        }
        BigInteger x = new BigInteger(1, Arrays.copyOfRange(raw, 1, 33));
        BigInteger y = new BigInteger(1, Arrays.copyOfRange(raw, 33, 65));
        return KeyFactory.getInstance("EC")
                .generatePublic(new ECPublicKeySpec(new ECPoint(x, y), parameters));
    }

    /** Uncompressed point, the format node's ECDH already produces. */
    static String rawPublic(PublicKey key) {
        ECPoint point = ((ECPublicKey) key).getW();
        byte[] raw = new byte[65];
        raw[0] = 4;
        writeFixed(raw, 1, point.getAffineX());
        writeFixed(raw, 33, point.getAffineY());
        return encode(raw);
    }

    private static void writeFixed(byte[] target, int offset, BigInteger value) {
        byte[] bytes = value.toByteArray();
        int length = Math.min(32, bytes.length);
        System.arraycopy(bytes, bytes.length - length, target, offset + 32 - length, length);
    }

    static byte[] secret(PrivateKey own, PublicKey peer) throws GeneralSecurityException {
        KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
        agreement.init(own);
        agreement.doPhase(peer, true);
        return agreement.generateSecret();
    }

    static byte[] hmac(byte[] key, String message) throws GeneralSecurityException {
        Mac mac = Mac.getInstance(HMAC);
        mac.init(new SecretKeySpec(key, HMAC));
        return mac.doFinal(message.getBytes(StandardCharsets.UTF_8));
    }

    static byte[] deriveToken(byte[] shared, String deviceId, String pcId,
                              String noncePhone, String noncePc) throws GeneralSecurityException {
        byte[] ikm = hmac(shared, "dha-pair-v1");
        return hmac(ikm, deviceId + "\u0000" + pcId + "\u0000" + noncePhone + "\u0000" + noncePc);
    }

    static String deviceId(PublicKey key) throws GeneralSecurityException {
        byte[] digest = MessageDigest.getInstance("SHA-256")
                .digest(rawPublic(key).getBytes(StandardCharsets.UTF_8));
        StringBuilder id = new StringBuilder();
        for (int index = 0; index < 16; index++) {
            id.append(String.format(Locale.ROOT, "%02x", digest[index] & 255));
        }
        return id.toString();
    }

    static String randomBase64(int bytes) {
        byte[] value = new byte[bytes];
        new SecureRandom().nextBytes(value);
        return encode(value);
    }

    static String pairingCode() {
        return String.format(Locale.ROOT, "%06d", new SecureRandom().nextInt(1000000));
    }

    static boolean equal(String left, String right) {
        return left != null && right != null && !left.isEmpty()
                && MessageDigest.isEqual(left.getBytes(StandardCharsets.UTF_8),
                right.getBytes(StandardCharsets.UTF_8));
    }

    static byte[] decode(String value, int expectedLength) throws GeneralSecurityException {
        if (value == null || value.length() > 512) throw new GeneralSecurityException("bad base64");
        byte[] decoded;
        try {
            decoded = android.util.Base64.decode(value, android.util.Base64.NO_WRAP);
        } catch (IllegalArgumentException invalid) {
            throw new GeneralSecurityException("bad base64", invalid);
        }
        if (expectedLength > 0 && decoded.length != expectedLength) {
            throw new GeneralSecurityException("bad length");
        }
        return decoded;
    }

    static String encode(byte[] value) {
        return android.util.Base64.encodeToString(value, android.util.Base64.NO_WRAP);
    }
}
