/**
 * Planning Center Services fixtures for pco-services tests.
 *
 * Shape and counts come from read-only GETs against the real Missio Sunday
 * Service (service type 1846441) on 30 Nov 2026. Person names, ids, notes and
 * other personal fields were removed; plan-person ids are synthetic.
 */

export const PCO_FIXTURE_PLANS = {
  "data": [
    {
      "type": "Plan",
      "id": "93665456",
      "attributes": {
        "title": "BIG CHURCH DECEMBER",
        "series_title": null,
        "dates": "December 6, 2026",
        "sort_date": "2026-12-06T09:30:00Z"
      },
      "relationships": {
        "plan_times": {
          "data": [
            { "type": "PlanTime", "id": "pt-3" },
            { "type": "PlanTime", "id": "pt-1" },
            { "type": "PlanTime", "id": "pt-2" }
          ]
        }
      }
    }
  ],
  "included": [
    { "type": "PlanTime", "id": "pt-1", "attributes": { "time_type": "other", "name": "Setup", "starts_at": "2026-12-05T12:00:00Z", "ends_at": "2026-12-05T13:30:00Z" } },
    { "type": "PlanTime", "id": "pt-2", "attributes": { "time_type": "rehearsal", "name": null, "starts_at": "2026-12-05T13:30:00Z", "ends_at": "2026-12-05T15:00:00Z" } },
    { "type": "PlanTime", "id": "pt-3", "attributes": { "time_type": "service", "name": null, "starts_at": "2026-12-06T07:30:00Z", "ends_at": "2026-12-06T09:30:00Z" } }
  ]
};

export const PCO_FIXTURE_TEAMS = {
  "data": [
    {
      "type": "Team",
      "id": "7652627",
      "attributes": {
        "name": "Audio/Visual",
        "archived_at": null
      },
      "relationships": {
        "team_positions": {
          "data": [
            {
              "type": "TeamPosition",
              "id": "40418681"
            },
            {
              "type": "TeamPosition",
              "id": "40418683"
            },
            {
              "type": "TeamPosition",
              "id": "40418682"
            }
          ]
        }
      }
    },
    {
      "type": "Team",
      "id": "7652645",
      "attributes": {
        "name": "Hospitality",
        "archived_at": null
      },
      "relationships": {
        "team_positions": {
          "data": [
            {
              "type": "TeamPosition",
              "id": "40418844"
            },
            {
              "type": "TeamPosition",
              "id": "40418845"
            }
          ]
        }
      }
    },
    {
      "type": "Team",
      "id": "7652647",
      "attributes": {
        "name": "Service Leaders",
        "archived_at": null
      },
      "relationships": {
        "team_positions": {
          "data": [
            {
              "type": "TeamPosition",
              "id": "40418783"
            },
            {
              "type": "TeamPosition",
              "id": "40418784"
            },
            {
              "type": "TeamPosition",
              "id": "40418785"
            }
          ]
        }
      }
    },
    {
      "type": "Team",
      "id": "7652650",
      "attributes": {
        "name": "Host",
        "archived_at": null
      },
      "relationships": {
        "team_positions": {
          "data": [
            {
              "type": "TeamPosition",
              "id": "40418795"
            }
          ]
        }
      }
    },
    {
      "type": "Team",
      "id": "7652654",
      "attributes": {
        "name": "Intercession",
        "archived_at": null
      },
      "relationships": {
        "team_positions": {
          "data": [
            {
              "type": "TeamPosition",
              "id": "40418821"
            },
            {
              "type": "TeamPosition",
              "id": "40418822"
            }
          ]
        }
      }
    },
    {
      "type": "Team",
      "id": "7652661",
      "attributes": {
        "name": "Worship Team",
        "archived_at": null
      },
      "relationships": {
        "team_positions": {
          "data": [
            {
              "type": "TeamPosition",
              "id": "40418848"
            },
            {
              "type": "TeamPosition",
              "id": "40418850"
            },
            {
              "type": "TeamPosition",
              "id": "40418851"
            },
            {
              "type": "TeamPosition",
              "id": "40418997"
            },
            {
              "type": "TeamPosition",
              "id": "40418849"
            },
            {
              "type": "TeamPosition",
              "id": "40418854"
            },
            {
              "type": "TeamPosition",
              "id": "40418853"
            },
            {
              "type": "TeamPosition",
              "id": "40418847"
            },
            {
              "type": "TeamPosition",
              "id": "40418846"
            }
          ]
        }
      }
    },
    {
      "type": "Team",
      "id": "7652700",
      "attributes": {
        "name": "Setup/Teardown Team (Team 1)",
        "archived_at": null
      },
      "relationships": {
        "team_positions": {
          "data": [
            {
              "type": "TeamPosition",
              "id": "40419025"
            },
            {
              "type": "TeamPosition",
              "id": "40419032"
            }
          ]
        }
      }
    }
  ],
  "included": [
    {
      "type": "TeamPosition",
      "id": "40418681",
      "attributes": {
        "name": "FOH"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418683",
      "attributes": {
        "name": "Livestream"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418682",
      "attributes": {
        "name": "Slides"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418844",
      "attributes": {
        "name": "Hospitality Lead"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418845",
      "attributes": {
        "name": "Hospitality Team"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418783",
      "attributes": {
        "name": "Gathering Leader"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418784",
      "attributes": {
        "name": "Ministry Leader"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418785",
      "attributes": {
        "name": "Service Leader"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418795",
      "attributes": {
        "name": "Service Host"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418821",
      "attributes": {
        "name": "Intercession Lead"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418822",
      "attributes": {
        "name": "Intercession Team"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418848",
      "attributes": {
        "name": "Acoustic Guitar"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418850",
      "attributes": {
        "name": "Bass"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418851",
      "attributes": {
        "name": "Cajon"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418997",
      "attributes": {
        "name": "Drums"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418849",
      "attributes": {
        "name": "Electric Guitar"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418854",
      "attributes": {
        "name": "MD"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418853",
      "attributes": {
        "name": "Piano"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418847",
      "attributes": {
        "name": "Vocal"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40418846",
      "attributes": {
        "name": "Worship Leader"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40419025",
      "attributes": {
        "name": "Setup/Teardown Lead"
      }
    },
    {
      "type": "TeamPosition",
      "id": "40419032",
      "attributes": {
        "name": "Setup/Teardown Team"
      }
    }
  ]
};

export const PCO_FIXTURE_TEAM_MEMBERS = {
  "data": [
    {
      "type": "PlanPerson",
      "id": "pp-1",
      "attributes": {
        "status": "C",
        "team_position_name": "FOH"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652627"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-2",
      "attributes": {
        "status": "C",
        "team_position_name": "Slides"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652627"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-3",
      "attributes": {
        "status": "C",
        "team_position_name": "Acoustic Guitar"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652661"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-4",
      "attributes": {
        "status": "C",
        "team_position_name": "MD"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652661"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-5",
      "attributes": {
        "status": "C",
        "team_position_name": "Service Leader"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652647"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-6",
      "attributes": {
        "status": "U",
        "team_position_name": "Ministry Leader"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652647"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-7",
      "attributes": {
        "status": "U",
        "team_position_name": "Gathering Leader"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652647"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-8",
      "attributes": {
        "status": "C",
        "team_position_name": "Electric Guitar"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652661"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-9",
      "attributes": {
        "status": "C",
        "team_position_name": "Vocal"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652661"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-10",
      "attributes": {
        "status": "C",
        "team_position_name": "Worship Leader"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652661"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-11",
      "attributes": {
        "status": "C",
        "team_position_name": "Vocal"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652661"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-12",
      "attributes": {
        "status": "U",
        "team_position_name": "Bass"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652661"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-13",
      "attributes": {
        "status": "C",
        "team_position_name": "Drums"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652661"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-14",
      "attributes": {
        "status": "U",
        "team_position_name": "Piano"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652661"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-15",
      "attributes": {
        "status": "D",
        "team_position_name": "Service Host"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652650"
          }
        }
      }
    },
    {
      "type": "PlanPerson",
      "id": "pp-16",
      "attributes": {
        "status": "D",
        "team_position_name": "Intercession Lead"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652654"
          }
        }
      }
    }
  ]
};

export const PCO_FIXTURE_NEEDED_POSITIONS = {
  "data": [
    {
      "type": "NeededPosition",
      "id": "np-1",
      "attributes": {
        "quantity": 1,
        "team_position_name": "Hospitality Lead"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652645"
          }
        }
      }
    },
    {
      "type": "NeededPosition",
      "id": "np-2",
      "attributes": {
        "quantity": 1,
        "team_position_name": "Intercession Team"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652654"
          }
        }
      }
    },
    {
      "type": "NeededPosition",
      "id": "np-3",
      "attributes": {
        "quantity": 1,
        "team_position_name": "Vocal"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652661"
          }
        }
      }
    },
    {
      "type": "NeededPosition",
      "id": "np-4",
      "attributes": {
        "quantity": 1,
        "team_position_name": "Intercession Lead"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652654"
          }
        }
      }
    },
    {
      "type": "NeededPosition",
      "id": "np-5",
      "attributes": {
        "quantity": 1,
        "team_position_name": "Service Host"
      },
      "relationships": {
        "team": {
          "data": {
            "type": "Team",
            "id": "7652650"
          }
        }
      }
    }
  ]
};
