import com.android.apksig.ApkVerifier;
import java.io.File;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.util.HexFormat;

/** Verify the actual APK with the SDK's verifier, not its human-readable CLI output. */
class VerifyApkSigner {
    public static void main(String[] args) throws Exception {
        if (args.length != 1) throw new IllegalArgumentException("Expected APK path");
        var result = new ApkVerifier.Builder(new File(args[0])).build().verify();
        if (!result.isVerified()) {
            throw new IllegalStateException("APK signature verification failed: " + result.getErrors());
        }
        var certificates = result.getSignerCertificates();
        if (certificates.size() != 1) {
            throw new IllegalStateException("Expected exactly one APK signer");
        }
        X509Certificate certificate = certificates.get(0);
        // No signing key rotation or SDK-specific signing identities are authorized.
        var lineage = result.getSigningCertificateLineage();
        if (lineage != null && lineage.getCertificatesInLineage().size() > 1) {
            throw new IllegalStateException("Signing certificate rotation is not permitted");
        }
        for (var signer : result.getV3SchemeSigners()) {
            if (!certificate.equals(signer.getCertificate())) {
                throw new IllegalStateException("Different v3 signing identity");
            }
        }
        for (var signer : result.getV31SchemeSigners()) {
            if (!certificate.equals(signer.getCertificate())) {
                throw new IllegalStateException("Different v3.1 signing identity");
            }
        }
        System.out.println(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded())));
    }
}
