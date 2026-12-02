import com.dha.harness.RemoteGrant;

public final class RemoteGrantTest {
    private static int checks = 0;
    private static void check(boolean condition) {
        checks++;
        if (!condition) throw new AssertionError("check " + checks);
    }

    public static void main(String[] args) {
        RemoteGrant grants = new RemoteGrant();
        String id = grants.request("host-a", "phone.status", "读取权限状态", 0);
        check(!grants.consume(id, "host-a", "phone.status", 1));
        check(grants.allow(id, 2));
        check(!grants.allow(id, 2));
        check(!grants.consume(id, "host-b", "phone.status", 3));
        check(grants.consume(id, "host-a", "phone.status", 4));
        check(!grants.consume(id, "host-a", "phone.status", 5));

        id = grants.request("host-a", "phone.status", "", 0);
        check(!grants.allow(id, 120000));
        id = grants.request("host-a", "phone.status", "", 0);
        check(grants.allow(id, 1));
        grants.revoke("host-a");
        check(!grants.consume(id, "host-a", "phone.status", 2));

        // Risk tiers: a read action and a write action are not interchangeable.
        check(RemoteGrant.RISK_READ.equals(RemoteGrant.riskOf("phone.status")));
        check(RemoteGrant.RISK_READ.equals(RemoteGrant.riskOf("phone.screenshot")));
        check(RemoteGrant.RISK_WRITE.equals(RemoteGrant.riskOf("phone.tap")));
        check(RemoteGrant.RISK_WRITE.equals(RemoteGrant.riskOf("phone.type")));
        check(RemoteGrant.RISK_DANGER.equals(RemoteGrant.riskOf("phone.launch")));
        check(RemoteGrant.riskOf("shell.exec") == null);
        check(RemoteGrant.riskOf(null) == null);

        boolean rejected = false;
        try { grants.request("host-a", "shell.exec", "", 0); }
        catch (IllegalArgumentException expected) { rejected = true; }
        check(rejected);

        // A grant is bound to the action that asked for it, not just to the peer.
        id = grants.request("host-a", "phone.tap", "点击坐标 (1, 2)", 0);
        check(grants.allow(id, 1));
        check(!grants.consume(id, "host-a", "phone.type", 2));
        check(grants.consume(id, "host-a", "phone.tap", 3));

        // Withdrawal drops a pending request so the dialog cannot be approved later.
        id = grants.request("host-a", "phone.swipe", "滑动", 0);
        check(grants.withdraw(id));
        check(!grants.allow(id, 1));
        check(!grants.withdraw(id));

        // Detail text is bounded; an over-long body cannot bloat the dialog.
        StringBuilder longDetail = new StringBuilder();
        for (int index = 0; index < 900; index++) longDetail.append('长');
        id = grants.request("host-a", "phone.type", longDetail.toString(), 0);
        check(grants.detail(id).length() == 400);

        id = grants.request("  host-a  ", "phone.status", "", 0);
        check(grants.allow(id, 1));
        check(grants.consume(id, "host-a", "phone.status", 2));

        boolean blankPeer = false;
        try { grants.request("   ", "phone.status", "", 0); }
        catch (IllegalArgumentException expected) { blankPeer = true; }
        check(blankPeer);

        System.out.println("RemoteGrant: " + checks + " checks passed");
    }
}
