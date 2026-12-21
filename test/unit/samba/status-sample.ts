/** The answer of smbstatus --json with one client connected to share data and one open file. */
export const SAMPLE_STATUS = JSON.stringify({
  timestamp: "2026-12-20T23:26:16.681716+0000",
  version: "4.23.14",
  smb_conf: "/etc/samba/smb.conf",
  sessions: {
    "504641066": {
      session_id: "504641066",
      server_id: { pid: "289", unique_id: "85" },
      uid: 1001,
      gid: 64001,
      username: "alice",
      groupname: "smbusers",
      creation_time: "2026-12-20T23:26:12.636562+00:00",
      remote_machine: "172.19.0.3",
      hostname: "ipv4:172.19.0.3:53292",
      session_dialect: "SMB3_11",
      encryption: { cipher: "-", degree: "none" },
      signing: { cipher: "AES-128-CMAC", degree: "partial" },
    },
  },
  tcons: {
    "3997127227": {
      service: "data",
      server_id: { pid: "289" },
      tcon_id: "3997127227",
      session_id: "504641066",
      machine: "172.19.0.3",
      connected_at: "2026-12-20T23:26:12.641320+00:00",
      encryption: { cipher: "-", degree: "none" },
    },
  },
  open_files: {
    "/shares/data/a.txt": {
      service_path: "/shares/data",
      filename: "a.txt",
      num_pending_deletes: 0,
      opens: {
        "289/3": {
          server_id: { pid: "289" },
          uid: 1000,
          share_file_id: "3",
          sharemode: { text: "RW" },
          access_mask: { text: "RW" },
          opened_at: "2026-12-20T23:26:14.000000+00:00",
        },
      },
    },
  },
});

export const EMPTY_STATUS = JSON.stringify({
  version: "4.23.14",
  sessions: {},
  tcons: {},
  open_files: {},
});
