/**
 * Planning Center fixtures for pco-roster tests.
 *
 * Team positions and the shape of the Worship Team (7652661) assignments and
 * plan members come from read-only GETs on 30 Nov 2026. Every person id, name,
 * email, phone and reason is synthetic: ids 900001+ and "Volunteer N".
 */

export const PCO_ROSTER_FIXTURE_ASSIGNMENTS = {
  "data": [
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-1",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900001"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418846"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-2",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900002"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418846"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-3",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900003"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418847"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-4",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900004"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418847"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-5",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900005"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418853"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-6",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900006"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418853"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-7",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900005"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418854"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-8",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900007"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418849"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-9",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900008"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418849"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-10",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900009"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418851"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-11",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900010"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418851"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-12",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900008"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418851"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-13",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900006"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418851"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-14",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900011"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418850"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-15",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900012"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418850"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-16",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900008"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418848"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-17",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900002"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418848"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-18",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900006"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418848"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-19",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900005"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418850"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-20",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900013"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418849"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-21",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900014"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418847"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-22",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900015"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418997"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-23",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900008"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418997"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-24",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900006"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418997"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-25",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900016"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418997"
          }
        }
      }
    },
    {
      "type": "PersonTeamPositionAssignment",
      "id": "ptpa-26",
      "relationships": {
        "person": {
          "data": {
            "type": "Person",
            "id": "900001"
          }
        },
        "team_position": {
          "data": {
            "type": "TeamPosition",
            "id": "40418847"
          }
        }
      }
    }
  ],
  "included": [
    {
      "type": "TeamPosition",
      "id": "40418846",
      "attributes": {
        "name": "Worship Leader"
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
      "id": "40418853",
      "attributes": {
        "name": "Piano"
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
      "id": "40418849",
      "attributes": {
        "name": "Electric Guitar"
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
      "id": "40418850",
      "attributes": {
        "name": "Bass"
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
      "id": "40418997",
      "attributes": {
        "name": "Drums"
      }
    },
    {
      "type": "Person",
      "id": "900001",
      "attributes": {
        "full_name": "Volunteer 1"
      }
    },
    {
      "type": "Person",
      "id": "900002",
      "attributes": {
        "full_name": "Volunteer 2"
      }
    },
    {
      "type": "Person",
      "id": "900003",
      "attributes": {
        "full_name": "Volunteer 3"
      }
    },
    {
      "type": "Person",
      "id": "900004",
      "attributes": {
        "full_name": "Volunteer 4"
      }
    },
    {
      "type": "Person",
      "id": "900005",
      "attributes": {
        "full_name": "Volunteer 5"
      }
    },
    {
      "type": "Person",
      "id": "900006",
      "attributes": {
        "full_name": "Volunteer 6"
      }
    },
    {
      "type": "Person",
      "id": "900007",
      "attributes": {
        "full_name": "Volunteer 7"
      }
    },
    {
      "type": "Person",
      "id": "900008",
      "attributes": {
        "full_name": "Volunteer 8"
      }
    },
    {
      "type": "Person",
      "id": "900009",
      "attributes": {
        "full_name": "Volunteer 9"
      }
    },
    {
      "type": "Person",
      "id": "900010",
      "attributes": {
        "full_name": "Volunteer 10"
      }
    },
    {
      "type": "Person",
      "id": "900011",
      "attributes": {
        "full_name": "Volunteer 11"
      }
    },
    {
      "type": "Person",
      "id": "900012",
      "attributes": {
        "full_name": "Volunteer 12"
      }
    },
    {
      "type": "Person",
      "id": "900013",
      "attributes": {
        "full_name": "Volunteer 13"
      }
    },
    {
      "type": "Person",
      "id": "900014",
      "attributes": {
        "full_name": "Volunteer 14"
      }
    },
    {
      "type": "Person",
      "id": "900015",
      "attributes": {
        "full_name": "Volunteer 15"
      }
    },
    {
      "type": "Person",
      "id": "900016",
      "attributes": {
        "full_name": "Volunteer 16"
      }
    }
  ]
};

/** Worship Team rows on plan 93665456 (statuses and positions as read; people synthetic). */
export const PCO_ROSTER_FIXTURE_PLAN_MEMBERS = [
  {
    "type": "PlanPerson",
    "id": "pp-w1",
    "attributes": {
      "name": "Volunteer 2",
      "status": "C",
      "team_position_name": "Acoustic Guitar",
      "decline_reason": null
    },
    "relationships": {
      "team": {
        "data": {
          "type": "Team",
          "id": "7652661"
        }
      },
      "person": {
        "data": {
          "type": "Person",
          "id": "900002"
        }
      }
    }
  },
  {
    "type": "PlanPerson",
    "id": "pp-w2",
    "attributes": {
      "name": "Volunteer 5",
      "status": "C",
      "team_position_name": "MD",
      "decline_reason": null
    },
    "relationships": {
      "team": {
        "data": {
          "type": "Team",
          "id": "7652661"
        }
      },
      "person": {
        "data": {
          "type": "Person",
          "id": "900005"
        }
      }
    }
  },
  {
    "type": "PlanPerson",
    "id": "pp-w3",
    "attributes": {
      "name": "Volunteer 13",
      "status": "C",
      "team_position_name": "Electric Guitar",
      "decline_reason": null
    },
    "relationships": {
      "team": {
        "data": {
          "type": "Team",
          "id": "7652661"
        }
      },
      "person": {
        "data": {
          "type": "Person",
          "id": "900013"
        }
      }
    }
  },
  {
    "type": "PlanPerson",
    "id": "pp-w4",
    "attributes": {
      "name": "Volunteer 14",
      "status": "C",
      "team_position_name": "Vocal",
      "decline_reason": null
    },
    "relationships": {
      "team": {
        "data": {
          "type": "Team",
          "id": "7652661"
        }
      },
      "person": {
        "data": {
          "type": "Person",
          "id": "900014"
        }
      }
    }
  },
  {
    "type": "PlanPerson",
    "id": "pp-w5",
    "attributes": {
      "name": "Volunteer 2",
      "status": "C",
      "team_position_name": "Worship Leader",
      "decline_reason": null
    },
    "relationships": {
      "team": {
        "data": {
          "type": "Team",
          "id": "7652661"
        }
      },
      "person": {
        "data": {
          "type": "Person",
          "id": "900002"
        }
      }
    }
  },
  {
    "type": "PlanPerson",
    "id": "pp-w6",
    "attributes": {
      "name": "Volunteer 1",
      "status": "C",
      "team_position_name": "Vocal",
      "decline_reason": null
    },
    "relationships": {
      "team": {
        "data": {
          "type": "Team",
          "id": "7652661"
        }
      },
      "person": {
        "data": {
          "type": "Person",
          "id": "900001"
        }
      }
    }
  },
  {
    "type": "PlanPerson",
    "id": "pp-w7",
    "attributes": {
      "name": "Volunteer 11",
      "status": "U",
      "team_position_name": "Bass",
      "decline_reason": null
    },
    "relationships": {
      "team": {
        "data": {
          "type": "Team",
          "id": "7652661"
        }
      },
      "person": {
        "data": {
          "type": "Person",
          "id": "900011"
        }
      }
    }
  },
  {
    "type": "PlanPerson",
    "id": "pp-w8",
    "attributes": {
      "name": "Volunteer 15",
      "status": "C",
      "team_position_name": "Drums",
      "decline_reason": null
    },
    "relationships": {
      "team": {
        "data": {
          "type": "Team",
          "id": "7652661"
        }
      },
      "person": {
        "data": {
          "type": "Person",
          "id": "900015"
        }
      }
    }
  },
  {
    "type": "PlanPerson",
    "id": "pp-w9",
    "attributes": {
      "name": "Volunteer 5",
      "status": "U",
      "team_position_name": "Piano",
      "decline_reason": null
    },
    "relationships": {
      "team": {
        "data": {
          "type": "Team",
          "id": "7652661"
        }
      },
      "person": {
        "data": {
          "type": "Person",
          "id": "900005"
        }
      }
    }
  }
];
